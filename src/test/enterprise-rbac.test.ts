// @vitest-environment node

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { asUser, buildWebm } from "./helpers";

describe("Enterprise Multi-User Hierarchy, Direct Users & Organization Isolation", () => {
  let tempDir: string;
  let origEnv: NodeJS.ProcessEnv;

  beforeEach(() => {
    origEnv = { ...process.env };
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "loom-enterprise-test-"));
    process.env["USERS_DATABASE_FILE"] = path.join(tempDir, "users-db.json");
    process.env["ENTERPRISE_DATABASE_FILE"] = path.join(tempDir, "enterprise-db.json");
    process.env["DATABASE_FILE"] = path.join(tempDir, "videos-db.json");
    process.env["VIDEO_STORAGE_DIR"] = path.join(tempDir, "videos");
  });

  afterEach(() => {
    process.env = origEnv;
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it("supports Super Admin registering companies/colleges/universities/firms, enrolling members, direct user signup, and strict org isolation", async () => {
    const { handleApiRequest } = await import("../server/api");

    // 1. Direct User registers independently without needing an enterprise org
    const directRegRes = await handleApiRequest(
      new Request("http://localhost/api/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "Solo Creator",
          email: "solo@creator.io",
          phone: "+1 555 111 2222",
          password: "Password123",
          confirmPassword: "Password123",
          accountCategory: "direct_user",
        }),
      }),
    );
    expect(directRegRes.status).toBe(201);
    const directRegData = (await directRegRes.json()) as {
      user: { id: string; userCategory: string; role: string };
    };
    expect(directRegData.user.userCategory).toBe("direct_user");
    expect(directRegData.user.role).toBe("creator");

    // Direct user CANNOT register organizations (Super Admin only -> 403)
    const unauthorizedOrgCreate = await handleApiRequest(
      new Request("http://localhost/api/enterprise/organizations", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...asUser(directRegData.user.id) },
        body: JSON.stringify({ name: "Unauthorized Org", type: "company" }),
      }),
    );
    expect(unauthorizedOrgCreate.status).toBe(403);

    // 2. Super Admin (u-1 / Ruba) registers a Company with Org Admin, plus College, University, and Firm
    const companyRes = await handleApiRequest(
      new Request("http://localhost/api/enterprise/organizations", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...asUser("u-1") },
        body: JSON.stringify({
          name: "Acme Robotics Inc",
          type: "company",
          domain: "acmerobotics.com",
          plan: "enterprise",
          seatLimit: 2,
          adminName: "Acme Admin",
          adminEmail: "admin@acmerobotics.com",
          adminPassword: "Password123",
        }),
      }),
    );
    expect(companyRes.status).toBe(201);
    const companyData = (await companyRes.json()) as {
      organization: { id: string; type: string };
      orgAdmin: { id: string; role: string; userCategory: string; organizationId: string };
    };
    expect(companyData.organization.type).toBe("company");
    expect(companyData.orgAdmin.role).toBe("org_admin");
    expect(companyData.orgAdmin.userCategory).toBe("organization");
    const orgA = companyData.organization.id;
    const adminA = companyData.orgAdmin.id;

    // Register College, University, and Firm under same unified org architecture
    for (const [type, name] of [
      ["college", "St. Xavier Engineering College"],
      ["university", "Global Tech University"],
      ["firm", "LexGuard Law Firm"],
    ] as const) {
      const res = await handleApiRequest(
        new Request("http://localhost/api/enterprise/organizations", {
          method: "POST",
          headers: { "Content-Type": "application/json", ...asUser("u-1") },
          body: JSON.stringify({ name, type }),
        }),
      );
      expect(res.status).toBe(201);
    }

    // Create Org B ("LexGuard" or second company) with its own Org Admin B
    const orgBRes = await handleApiRequest(
      new Request("http://localhost/api/enterprise/organizations", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...asUser("u-1") },
        body: JSON.stringify({
          name: "BetaBio Corp",
          type: "company",
          adminName: "Beta Admin",
          adminEmail: "admin@betabio.com",
          adminPassword: "Password123",
        }),
      }),
    );
    expect(orgBRes.status).toBe(201);
    const orgBData = (await orgBRes.json()) as {
      organization: { id: string };
      orgAdmin: { id: string };
    };
    const orgB = orgBData.organization.id;
    const adminB = orgBData.orgAdmin.id;

    // 3. Org Admin A enrolls an employee directly within seatLimit (2)
    const enrollRes = await handleApiRequest(
      new Request(`http://localhost/api/enterprise/organizations/${orgA}/enroll`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...asUser(adminA) },
        body: JSON.stringify({
          name: "Acme Employee One",
          email: "emp1@acmerobotics.com",
          designation: "Hardware Engineer",
          role: "creator",
          password: "Password123",
        }),
      }),
    );
    expect(enrollRes.status).toBe(201);
    const enrollData = (await enrollRes.json()) as {
      member: { id: string; organizationId: string };
    };
    const empA = enrollData.member.id;
    expect(enrollData.member.organizationId).toBe(orgA);

    // Seat limit check (2 seats already used: adminA + empA -> 3rd enroll blocked with 403)
    const seatFullRes = await handleApiRequest(
      new Request(`http://localhost/api/enterprise/organizations/${orgA}/enroll`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...asUser(adminA) },
        body: JSON.stringify({
          name: "Overflow User",
          email: "overflow@acmerobotics.com",
          password: "Password123",
        }),
      }),
    );
    expect(seatFullRes.status).toBe(403);

    // 4. Org Admin A uploads a private company video
    const formA = new FormData();
    formA.append("file", new Blob([buildWebm(9)], { type: "video/webm" }), "q4.webm");
    formA.append("title", "Acme Confidential Prototype");
    formA.append("visibility", "private");
    formA.append("autoTranscribe", "false");

    const uploadARes = await handleApiRequest(
      new Request("http://localhost/api/videos/upload", {
        method: "POST",
        headers: { ...asUser(empA) },
        body: formA,
      }),
    );
    expect(uploadARes.status).toBe(201);
    const { video: videoA } = (await uploadARes.json()) as {
      video: { id: string; organizationId: string };
    };
    expect(videoA.organizationId).toBe(orgA);

    // 5. STRICT ISOLATION CHECKS: Org B Admin & Direct User CANNOT access Org A's video, members, or stats
    const crossOrgVideoGet = await handleApiRequest(
      new Request(`http://localhost/api/videos/${videoA.id}`, {
        headers: { ...asUser(adminB) },
      }),
    );
    expect(crossOrgVideoGet.status).toBe(403);

    const crossOrgVideoDel = await handleApiRequest(
      new Request(`http://localhost/api/videos/${videoA.id}`, {
        method: "DELETE",
        headers: { ...asUser(adminB) },
      }),
    );
    expect(crossOrgVideoDel.status).toBe(403);

    const directUserVideoGet = await handleApiRequest(
      new Request(`http://localhost/api/videos/${videoA.id}`, {
        headers: { ...asUser(directRegData.user.id) },
      }),
    );
    expect(directUserVideoGet.status).toBe(403);

    const crossOrgMembers = await handleApiRequest(
      new Request(`http://localhost/api/enterprise/organizations/${orgA}/members`, {
        headers: { ...asUser(adminB) },
      }),
    );
    expect(crossOrgMembers.status).toBe(403);

    const crossOrgVideosQuery = await handleApiRequest(
      new Request(`http://localhost/api/videos?organizationId=${orgA}`, {
        headers: { ...asUser(adminB) },
      }),
    );
    expect(crossOrgVideosQuery.status).toBe(403);

    // Org B's video listing must NOT include Org A's private video
    const orgBListRes = await handleApiRequest(
      new Request("http://localhost/api/videos", {
        headers: { ...asUser(adminB) },
      }),
    );
    const orgBListData = (await orgBListRes.json()) as { videos: Array<{ id: string }> };
    expect(orgBListData.videos.some((v) => v.id === videoA.id)).toBe(false);

    // Same-organization Admin (adminA) CAN view & manage Org A's video
    const sameOrgAdminGet = await handleApiRequest(
      new Request(`http://localhost/api/videos/${videoA.id}`, {
        headers: { ...asUser(adminA) },
      }),
    );
    expect(sameOrgAdminGet.status).toBe(200);

    // Scoped analytics checks
    const superAnalytics = (await (
      await handleApiRequest(
        new Request("http://localhost/api/enterprise/analytics", {
          headers: { ...asUser("u-1") },
        }),
      )
    ).json()) as { scope: string; totalOrganizations: number };
    expect(superAnalytics.scope).toBe("platform");
    expect(superAnalytics.totalOrganizations).toBe(5);

    const orgBAnalytics = (await (
      await handleApiRequest(
        new Request("http://localhost/api/enterprise/analytics", {
          headers: { ...asUser(adminB) },
        }),
      )
    ).json()) as {
      scope: string;
      totalOrganizations: number;
      organizationBreakdown: Array<{ id: string }>;
    };
    expect(orgBAnalytics.scope).toBe("organization");
    expect(orgBAnalytics.totalOrganizations).toBe(1);
    expect(orgBAnalytics.organizationBreakdown[0]?.id).toBe(orgB);

    const directAnalytics = (await (
      await handleApiRequest(
        new Request("http://localhost/api/enterprise/analytics", {
          headers: { ...asUser(directRegData.user.id) },
        }),
      )
    ).json()) as { scope: string; totalOrganizations: number };
    expect(directAnalytics.scope).toBe("direct_personal");
    expect(directAnalytics.totalOrganizations).toBe(0);
  });
});
