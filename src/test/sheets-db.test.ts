import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  buildRichSheetUserPayload,
  buildSheetVideoPayload,
  clearUsersInGoogleSheets,
  generateUniqueId,
  SHEET_SCHEMA,
  syncBulkToGoogleSheets,
  syncUserToGoogleSheets,
  syncVideoToGoogleSheets,
  testSheetsConnection,
  type SheetUserPayload,
} from "@/server/sheets";
import { metadataRepository } from "@/server/db-adapter";
import { handleApiRequest } from "@/server/api";
import { asUser } from "./helpers";

describe("Google Sheets Metadata Database & Modular Adapter", () => {
  it("defines the spreadsheet tabs without storing password hashes", () => {
    expect(Object.keys(SHEET_SCHEMA)).toEqual([
      "Users",
      "Videos",
      "Submissions",
      "VideoLinks",
      "Reviews",
      "Notifications",
      "Categories",
      "Tags",
      "VideoTags",
      "Channels",
      "Groups",
      "Folders",
      "VideoTranscripts",
      "ActivityLogs",
    ]);
    expect(SHEET_SCHEMA.Users).not.toContain("password_hash");
    expect(SHEET_SCHEMA.Users).toContain("video_1_link");
    expect(SHEET_SCHEMA.Users).toContain("all_video_links");
    expect(SHEET_SCHEMA.Users).toContain("wordpress_page_id");
    expect(SHEET_SCHEMA.Users).toContain("wordpress_page_url");
    expect(SHEET_SCHEMA.Videos).toContain("storage_key");
    expect(SHEET_SCHEMA.Videos).toContain("author_email");
    expect(SHEET_SCHEMA.Videos).toContain("video_link");
    expect(SHEET_SCHEMA.Videos).toContain("portal_video_url");
    expect(SHEET_SCHEMA.Videos).toContain("cms_url");
    expect(SHEET_SCHEMA.Submissions).toContain("application_number");
    expect(SHEET_SCHEMA.Submissions).toContain("video_link");
    expect(SHEET_SCHEMA.VideoLinks).toContain("video_link");
    expect(SHEET_SCHEMA.VideoLinks).toContain("cms_media_url");
    expect(SHEET_SCHEMA.VideoLinks).toContain("cms_post_url");
    expect(SHEET_SCHEMA.VideoLinks).toContain("portal_video_url");
    expect(SHEET_SCHEMA.Reviews).toContain("rejection_reason");
    expect(SHEET_SCHEMA.ActivityLogs).toContain("log_id");
  });

  it("reports unconfigured status truthfully when credentials are absent", async () => {
    delete process.env["GOOGLE_SHEETS_SPREADSHEET_ID"];
    delete process.env["GOOGLE_SERVICE_ACCOUNT_EMAIL"];
    delete process.env["GOOGLE_PRIVATE_KEY"];

    const status = await testSheetsConnection();
    expect(status.configured).toBe(false);
    expect(status.connected).toBe(false);
    expect(status.missingTabs.length).toBe(Object.keys(SHEET_SCHEMA).length);
  });

  it("authenticates Apps Script webhook syncs and excludes password hashes", async () => {
    const previousUrl = process.env["GOOGLE_SHEETS_WEBHOOK_URL"];
    const previousSecret = process.env["GOOGLE_SHEETS_WEBHOOK_SECRET"];
    const fetchMock = vi.fn<typeof fetch>(
      async () =>
        new Response(JSON.stringify({ synced: true }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
    );
    process.env["GOOGLE_SHEETS_WEBHOOK_URL"] = "https://script.google.com/macros/s/test/exec";
    process.env["GOOGLE_SHEETS_WEBHOOK_SECRET"] = "test-shared-secret";
    vi.stubGlobal("fetch", fetchMock);

    try {
      const user = {
        id: "student-1",
        name: "Student One",
        email: "student@example.test",
        role: "creator",
        passwordHash: "must-not-sync",
      } as SheetUserPayload;
      const result = await syncUserToGoogleSheets("register", user);

      expect(result.synced).toBe(true);
      const request = fetchMock.mock.calls[0]?.[1];
      const payload = JSON.parse(String(request?.body)) as {
        apiSecret: string;
        user: Record<string, unknown>;
      };
      expect(payload.apiSecret).toBe("test-shared-secret");
      expect(payload.user).not.toHaveProperty("passwordHash");
      expect(payload.user).not.toHaveProperty("password_hash");
      expect(new Headers(request?.headers).get("x-webhook-secret")).toBeNull();
    } finally {
      vi.unstubAllGlobals();
      if (previousUrl === undefined) delete process.env["GOOGLE_SHEETS_WEBHOOK_URL"];
      else process.env["GOOGLE_SHEETS_WEBHOOK_URL"] = previousUrl;
      if (previousSecret === undefined) delete process.env["GOOGLE_SHEETS_WEBHOOK_SECRET"];
      else process.env["GOOGLE_SHEETS_WEBHOOK_SECRET"] = previousSecret;
    }
  });

  it("does not call an Apps Script webhook without its shared secret", async () => {
    const previousUrl = process.env["GOOGLE_SHEETS_WEBHOOK_URL"];
    const previousSecret = process.env["GOOGLE_SHEETS_WEBHOOK_SECRET"];
    const fetchMock = vi.fn<typeof fetch>();
    process.env["GOOGLE_SHEETS_WEBHOOK_URL"] = "https://script.google.com/macros/s/test/exec";
    delete process.env["GOOGLE_SHEETS_WEBHOOK_SECRET"];
    vi.stubGlobal("fetch", fetchMock);

    try {
      const result = await syncUserToGoogleSheets("register", {
        id: "student-2",
        name: "Student Two",
        email: "student2@example.test",
        role: "creator",
      });
      expect(result.synced).toBe(false);
      expect(result.reason).toContain("GOOGLE_SHEETS_WEBHOOK_SECRET");
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
      if (previousUrl === undefined) delete process.env["GOOGLE_SHEETS_WEBHOOK_URL"];
      else process.env["GOOGLE_SHEETS_WEBHOOK_URL"] = previousUrl;
      if (previousSecret === undefined) delete process.env["GOOGLE_SHEETS_WEBHOOK_SECRET"];
      else process.env["GOOGLE_SHEETS_WEBHOOK_SECRET"] = previousSecret;
    }
  });

  it("performs CRUD, search, unique ID generation, and duplicate prevention via modular repository", async () => {
    const tmpFile = path.join(os.tmpdir(), `loom-entities-test-${Date.now()}.json`);
    process.env["CMS_ENTITIES_DB_FILE"] = tmpFile;

    try {
      const id1 = generateUniqueId("cat");
      const id2 = generateUniqueId("cat");
      expect(id1).not.toBe(id2);

      // Insert category
      const first = await metadataRepository.insert(
        "Categories",
        {
          category_id: id1,
          category_name: "Engineering Demos",
          description: "Code walkthroughs",
          created_at: new Date().toISOString(),
        },
        ["category_name"],
      );
      expect(first.inserted).toBe(true);

      // Prevent duplicate category name (case-insensitive)
      const dup = await metadataRepository.insert(
        "Categories",
        {
          category_id: id2,
          category_name: "engineering demos",
          description: "Duplicate",
          created_at: new Date().toISOString(),
        },
        ["category_name"],
      );
      expect(dup.inserted).toBe(false);
      expect(dup.record["category_id"]).toBe(id1);

      // Search
      const found = await metadataRepository.search("Categories", "walkthrough");
      expect(found.length).toBe(1);

      // Update
      const updated = await metadataRepository.update("Categories", "category_id", id1, {
        description: "Updated walkthroughs",
      });
      expect(updated?.["description"]).toBe("Updated walkthroughs");

      // Delete
      const removed = await metadataRepository.remove("Categories", "category_id", id1);
      expect(removed).toBe(true);
      const after = await metadataRepository.list("Categories");
      expect(after.length).toBe(0);
    } finally {
      if (fs.existsSync(tmpFile)) {
        fs.unlinkSync(tmpFile);
      }
    }
  });

  it("exposes /api/sheets/status and /api/cms/:tab endpoints", async () => {
    const tmpFile = path.join(os.tmpdir(), `loom-api-entities-${Date.now()}.json`);
    process.env["CMS_ENTITIES_DB_FILE"] = tmpFile;

    try {
      const statusRes = await handleApiRequest(
        new Request("http://localhost/api/sheets/status", { headers: asUser("u-1") }),
      );
      expect(statusRes.status).toBe(200);
      const anonymousRes = await handleApiRequest(
        new Request("http://localhost/api/sheets/status"),
      );
      expect(anonymousRes.status).toBe(401);
      const statusJson = (await statusRes.json()) as {
        configured: boolean;
        schemaTabs: string[];
      };
      expect(statusJson.configured).toBe(false);
      expect(statusJson.schemaTabs.length).toBe(Object.keys(SHEET_SCHEMA).length);

      const postRes = await handleApiRequest(
        new Request("http://localhost/api/cms/Tags", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...asUser("u-1"),
          },
          body: JSON.stringify({ tag_name: "Architecture" }),
        }),
      );
      expect(postRes.status).toBe(201);

      const getRes = await handleApiRequest(
        new Request("http://localhost/api/cms/Tags?search=arch", { headers: asUser("u-2") }),
      );
      expect(getRes.status).toBe(200);
      const getData = (await getRes.json()) as { records: Record<string, string>[] };
      expect(getData.records.length).toBe(1);
    } finally {
      if (fs.existsSync(tmpFile)) {
        fs.unlinkSync(tmpFile);
      }
    }
  });

  it("dispatches clear_non_admin_users webhook payload via clearUsersInGoogleSheets", async () => {
    const previousUrl = process.env["GOOGLE_SHEETS_WEBHOOK_URL"];
    const previousSecret = process.env["GOOGLE_SHEETS_WEBHOOK_SECRET"];
    const fetchMock = vi.fn<typeof fetch>(
      async () =>
        new Response(JSON.stringify({ synced: true, removedCount: 3, remainingCount: 1 }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
    );
    process.env["GOOGLE_SHEETS_WEBHOOK_URL"] = "https://script.google.com/macros/s/test/exec";
    process.env["GOOGLE_SHEETS_WEBHOOK_SECRET"] = "test-shared-secret";
    vi.stubGlobal("fetch", fetchMock);

    try {
      const result = await clearUsersInGoogleSheets({
        preserveSuperAdmins: true,
        actorEmail: "admin@example.test",
      });
      expect(result.synced).toBe(true);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      const bodyStr = String(fetchMock.mock.calls[0]?.[1]?.body || "");
      expect(bodyStr).toContain('"action":"clear_non_admin_users"');
    } finally {
      vi.unstubAllGlobals();
      if (previousUrl === undefined) delete process.env["GOOGLE_SHEETS_WEBHOOK_URL"];
      else process.env["GOOGLE_SHEETS_WEBHOOK_URL"] = previousUrl;
      if (previousSecret === undefined) delete process.env["GOOGLE_SHEETS_WEBHOOK_SECRET"];
      else process.env["GOOGLE_SHEETS_WEBHOOK_SECRET"] = previousSecret;
    }
  });

  it("includes resolved videoLink and portalVideoUrl when syncing videos to Google Sheets", async () => {
    const previousUrl = process.env["GOOGLE_SHEETS_WEBHOOK_URL"];
    const previousSecret = process.env["GOOGLE_SHEETS_WEBHOOK_SECRET"];
    const fetchMock = vi.fn<typeof fetch>(
      async () =>
        new Response(JSON.stringify({ synced: true }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
    );
    process.env["GOOGLE_SHEETS_WEBHOOK_URL"] = "https://script.google.com/macros/s/test/exec";
    process.env["GOOGLE_SHEETS_WEBHOOK_SECRET"] = "test-shared-secret";
    vi.stubGlobal("fetch", fetchMock);

    try {
      const payload = buildSheetVideoPayload(
        {
          id: "vid-link-test-1",
          title: "Personal Introduction & Core Strengths",
          description: "Test upload",
          ownerId: "usr-1",
          author: {
            id: "usr-1",
            name: "Pooja",
            email: "pooja@example.test",
            phone: "7530044868",
          },
          originalFilename: "intro.mp4",
          storageKey: "vid-link-test-1.mp4",
          fileSize: 524288,
          mimeType: "video/mp4",
          durationSec: 135,
          hue: 200,
          createdAt: "2026-12-14T10:00:00.000Z",
          updatedAt: "2026-12-14T10:00:00.000Z",
          status: "Needs Review",
          moderationStatus: "Pending",
          submissionStatus: "Pending Review",
          visibility: "private",
          views: 0,
          favorite: false,
          shared: false,
          isSample: false,
          category: "Personal Introduction & Core Strengths",
          assignmentId: "assignment-1",
          assignmentTitle: "Personal Introduction & Core Strengths",
          submissionMethod: "recorded",
          cmsUrl: "https://cms.govenics.com/2026/12/14/vid-link-test-1/",
          cmsEntryId: "401",
          cmsMediaId: "400",
          cmsMediaUrl: "https://cms.govenics.com/wp-content/uploads/2026/12/intro.mp4",
          cmsSyncStatus: "synced",
          tags: [],
        },
        "https://portal.example.test",
      );

      expect(payload.videoLink).toBe(
        "https://cms.govenics.com/wp-content/uploads/2026/12/intro.mp4",
      );
      expect(payload.portalVideoUrl).toBe("https://portal.example.test/videos/vid-link-test-1");
      expect(payload.adminReviewUrl).toBe(
        "https://portal.example.test/admin/reviews/vid-link-test-1",
      );

      const syncRes = await syncVideoToGoogleSheets("upload", payload);
      expect(syncRes.synced).toBe(true);
      const body = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body || "{}")) as {
        video?: Record<string, unknown>;
      };
      expect(body.video?.["videoLink"]).toBe(
        "https://cms.govenics.com/wp-content/uploads/2026/12/intro.mp4",
      );
      expect(body.video?.["portalVideoUrl"]).toBe(
        "https://portal.example.test/videos/vid-link-test-1",
      );
    } finally {
      vi.unstubAllGlobals();
      if (previousUrl === undefined) delete process.env["GOOGLE_SHEETS_WEBHOOK_URL"];
      else process.env["GOOGLE_SHEETS_WEBHOOK_URL"] = previousUrl;
      if (previousSecret === undefined) delete process.env["GOOGLE_SHEETS_WEBHOOK_SECRET"];
      else process.env["GOOGLE_SHEETS_WEBHOOK_SECRET"] = previousSecret;
    }
  });

  it("builds rich 5-video user payloads with completion analytics and supports bulk_sync webhook", async () => {
    const sampleVideo = {
      id: "vid-1",
      title: "Intro",
      description: "",
      ownerId: "student-5",
      author: {
        id: "student-5",
        name: "Jane Gracy",
        email: "janegracy.int2027g3@gmail.com",
        phone: "7845072426",
      },
      originalFilename: "intro.webm",
      storageKey: "vid-1.webm",
      mimeType: "video/webm",
      fileSize: 1000,
      durationSec: 120,
      hue: 200,
      createdAt: "2026-12-18T00:00:00.000Z",
      updatedAt: "2026-12-18T00:00:00.000Z",
      status: "Published" as const,
      submissionStatus: "Approved" as const,
      moderationStatus: "Approved" as const,
      visibility: "private" as const,
      views: 0,
      favorite: false,
      shared: false,
      isSample: false,
      category: "Personal Intro",
      assignmentId: "assignment-1" as const,
      assignmentTitle: "Personal Introduction & Core Strengths",
      cmsMediaUrl: "https://cms.govenics.com/wp-content/uploads/intro.webm",
      cmsUrl: "https://cms.govenics.com/student-video-assessment/student-jane/",
      cmsSyncStatus: "synced" as const,
      tags: [],
    };
    const rich = buildRichSheetUserPayload(
      {
        id: "student-5",
        candidateId: "cand-5",
        name: "Jane Gracy",
        email: "janegracy.int2027g3@gmail.com",
        phone: "7845072426",
        role: "student",
      },
      [sampleVideo],
      [],
      "https://loom-flame-alpha.vercel.app",
    );

    expect(rich.assessmentTaken).toBe("Yes");
    expect(rich.completedVideos).toBe(1);
    expect(rich.approvedVideos).toBe(1);
    expect(rich.completionStatus).toBe("In Progress (1/5)");
    expect(rich.video1Link).toBe("https://cms.govenics.com/wp-content/uploads/intro.webm");
    expect(rich.video1Status).toBe("Approved");
    expect(rich.video2Status).toBe("Not Submitted");
    expect(rich.portalStudentPageUrl).toBe("https://loom-flame-alpha.vercel.app/students/student-5");

    const previousUrl = process.env["GOOGLE_SHEETS_WEBHOOK_URL"];
    const previousSecret = process.env["GOOGLE_SHEETS_WEBHOOK_SECRET"];
    const fetchMock = vi.fn<typeof fetch>(
      async () =>
        new Response(JSON.stringify({ synced: true }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
    );
    process.env["GOOGLE_SHEETS_WEBHOOK_URL"] = "https://script.google.com/macros/s/test/exec";
    process.env["GOOGLE_SHEETS_WEBHOOK_SECRET"] = "test-shared-secret";
    vi.stubGlobal("fetch", fetchMock);

    try {
      const bulkResult = await syncBulkToGoogleSheets(
        { users: [rich], videos: [sampleVideo], submissions: [] },
        "https://loom-flame-alpha.vercel.app",
        { clearFirst: true },
      );
      expect(bulkResult.synced).toBe(true);
      expect(bulkResult.usersCount).toBe(1);
      const bulkBody = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body || "{}")) as {
        entity: string;
        action: string;
        clearFirst?: boolean;
        users?: Array<Record<string, unknown>>;
      };
      expect(bulkBody.entity).toBe("bulk");
      expect(bulkBody.action).toBe("reset_and_sync");
      expect(bulkBody.clearFirst).toBe(true);
      expect(bulkBody.users?.[0]?.["assessmentTaken"]).toBe("Yes");

      const previousWebhookSecret = process.env["GOOGLE_SHEETS_WEBHOOK_SECRET"];
      process.env["GOOGLE_SHEETS_WEBHOOK_SECRET"] = "pull-export-secret";
      try {
        const deniedRes = await handleApiRequest(
          new Request("https://loom-flame-alpha.vercel.app/api/admin/cms/sheets-export", {
            method: "GET",
            headers: { "x-webhook-secret": "wrong" },
          }),
        );
        expect(deniedRes.status).toBe(401);

        const exportRes = await handleApiRequest(
          new Request("https://loom-flame-alpha.vercel.app/api/admin/cms/sheets-export", {
            method: "GET",
            headers: { "x-webhook-secret": "pull-export-secret" },
          }),
        );
        expect(exportRes.status).toBe(200);
        const exportJson = (await exportRes.json()) as {
          success: boolean;
          users: unknown[];
          videos: unknown[];
          submissions: unknown[];
        };
        expect(exportJson.success).toBe(true);
        expect(Array.isArray(exportJson.users)).toBe(true);
        expect(Array.isArray(exportJson.videos)).toBe(true);
        expect(Array.isArray(exportJson.submissions)).toBe(true);
      } finally {
        if (previousWebhookSecret === undefined) delete process.env["GOOGLE_SHEETS_WEBHOOK_SECRET"];
        else process.env["GOOGLE_SHEETS_WEBHOOK_SECRET"] = previousWebhookSecret;
      }
    } finally {
      vi.unstubAllGlobals();
      if (previousUrl === undefined) delete process.env["GOOGLE_SHEETS_WEBHOOK_URL"];
      else process.env["GOOGLE_SHEETS_WEBHOOK_URL"] = previousUrl;
      if (previousSecret === undefined) delete process.env["GOOGLE_SHEETS_WEBHOOK_SECRET"];
      else process.env["GOOGLE_SHEETS_WEBHOOK_SECRET"] = previousSecret;
    }
  });
});
