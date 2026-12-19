// @vitest-environment node

import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { handleApiRequest } from "@/server/api";
import { PRESET_BACKGROUNDS } from "@/lib/studio-effects";
import { asUser, buildWebm } from "./helpers";

describe("TRUSTGRID End-to-End Essential Workflow", () => {
  it("provides real static Virtual Background image assets in public/backgrounds", () => {
    const expectedFiles = [
      "corporate-office.jpg",
      "home-office.jpg",
      "professional-studio.jpg",
      "neutral-background.jpg",
    ];
    for (const file of expectedFiles) {
      const fullPath = path.resolve(process.cwd(), "public", "backgrounds", file);
      expect(fs.existsSync(fullPath)).toBe(true);
      expect(fs.statSync(fullPath).size).toBeGreaterThan(1000);
    }

    const mappedUrls = PRESET_BACKGROUNDS.map((p) => p.imageUrl).filter(Boolean);
    expect(mappedUrls).toContain("/backgrounds/corporate-office.jpg");
    expect(mappedUrls).toContain("/backgrounds/home-office.jpg");
    expect(mappedUrls).toContain("/backgrounds/professional-studio.jpg");
    expect(mappedUrls).toContain("/backgrounds/neutral-background.jpg");
  });

  it("supports User Registration -> Login -> Upload Video -> CMS Sharing & Privacy -> Super Admin Review", async () => {
    const uniqueEmail = `e2e.${Date.now()}@trustgrid.test`;

    // 1. User Registration
    const regRes = await handleApiRequest(
      new Request("http://localhost/api/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "E2E Creator",
          email: uniqueEmail,
          phone: "+91 98765 43210",
          password: "Password123!",
          confirmPassword: "Password123!",
          role: "creator",
          userCategory: "direct_user",
        }),
      }),
    );
    expect(regRes.status).toBe(201);
    const regData = (await regRes.json()) as { user: { id: string; email: string } };
    const creatorId = regData.user.id;

    // 2. User Login
    const loginRes = await handleApiRequest(
      new Request("http://localhost/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: uniqueEmail,
          password: "Password123!",
        }),
      }),
    );
    expect(loginRes.status).toBe(200);
    const setCookie = loginRes.headers.get("set-cookie") || "";
    expect(setCookie).toContain("loom_session=");

    // 3. Upload a shared (public) video and a private video
    const uploadPublicForm = new FormData();
    uploadPublicForm.append("file", new Blob([buildWebm(12)], { type: "video/webm" }), "demo.webm");
    uploadPublicForm.append("title", "TRUSTGRID Shared Demo");
    uploadPublicForm.append("visibility", "public");
    uploadPublicForm.append("durationSec", "12");

    const pubUploadRes = await handleApiRequest(
      new Request("http://localhost/api/videos/upload", {
        method: "POST",
        headers: { ...asUser(creatorId) },
        body: uploadPublicForm,
      }),
    );
    expect(pubUploadRes.status).toBe(201);
    const pubUploadData = (await pubUploadRes.json()) as {
      video: { id: string };
      playbackUrl: string;
    };
    const publicVideoId = pubUploadData.video.id;
    expect(pubUploadData.playbackUrl).toContain(`/api/videos/${publicVideoId}/playback`);

    const uploadPrivateForm = new FormData();
    uploadPrivateForm.append(
      "file",
      new Blob([buildWebm(12)], { type: "video/webm" }),
      "priv.webm",
    );
    uploadPrivateForm.append("title", "TRUSTGRID Private Draft");
    uploadPrivateForm.append("visibility", "private");

    const privUploadRes = await handleApiRequest(
      new Request("http://localhost/api/videos/upload", {
        method: "POST",
        headers: { ...asUser(creatorId) },
        body: uploadPrivateForm,
      }),
    );
    expect(privUploadRes.status).toBe(201);
    const privUploadData = (await privUploadRes.json()) as { video: { id: string } };
    const privateVideoId = privUploadData.video.id;

    // 4. Shared CMS URL access in a fresh unauthenticated browser:
    // Public video is accessible, Private video is blocked (403)
    const unauthPublicRes = await handleApiRequest(
      new Request(`http://localhost/api/videos/${publicVideoId}`, { method: "GET" }),
    );
    expect(unauthPublicRes.status).toBe(200);

    const unauthPrivateRes = await handleApiRequest(
      new Request(`http://localhost/api/videos/${privateVideoId}`, { method: "GET" }),
    );
    expect(unauthPrivateRes.status).toBe(403);

    // 5. Super Admin Login -> View Videos from All Users (including private videos for moderation)
    const adminLoginRes = await handleApiRequest(
      new Request("http://localhost/api/auth/demo", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          role: "admin",
          email: "admin@loomstudio.io",
          name: "Ruba",
        }),
      }),
    );
    expect(adminLoginRes.status).toBe(200);
    const adminCookie = (adminLoginRes.headers.get("set-cookie") || "").split(";")[0] || "";
    expect(adminCookie).toContain("loom_session=");

    const meRes = await handleApiRequest(
      new Request("http://localhost/api/auth/me", {
        method: "GET",
        headers: { cookie: adminCookie },
      }),
    );
    expect(meRes.status).toBe(200);
    const adminData = (await meRes.json()) as {
      user: { id: string; userCategory: string };
    };
    expect(adminData.user.userCategory).toBe("super_admin");

    const adminListRes = await handleApiRequest(
      new Request("http://localhost/api/videos", {
        method: "GET",
        headers: { cookie: adminCookie },
      }),
    );
    expect(adminListRes.status).toBe(200);
    const adminList = (await adminListRes.json()) as { videos: Array<{ id: string }> };
    const ids = adminList.videos.map((v) => v.id);
    expect(ids).toContain(publicVideoId);
    expect(ids).toContain(privateVideoId);

    // Cleanup uploaded test videos
    await handleApiRequest(
      new Request(`http://localhost/api/videos/${publicVideoId}`, {
        method: "DELETE",
        headers: { ...asUser(creatorId) },
      }),
    );
    await handleApiRequest(
      new Request(`http://localhost/api/videos/${privateVideoId}`, {
        method: "DELETE",
        headers: { ...asUser(creatorId) },
      }),
    );
  });
});
