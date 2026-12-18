// @vitest-environment node

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { VideoRecord } from "@/server/types";
import { createRegisteredUser, findUserById, updateRegisteredUser } from "@/server/users";
import { ensureStudentWordPressPage, syncWordPressSubmission } from "@/server/wordpress";

const video: VideoRecord = {
  id: "vid-test-123",
  title: "Student video",
  description: "",
  ownerId: "student-123",
  author: {
    id: "student-123",
    name: "Student <One>",
    email: "student@example.test",
  },
  originalFilename: "submission.webm",
  storageKey: "vid-test-123.webm",
  fileSize: 1234,
  mimeType: "video/webm",
  durationSec: 60,
  hue: 180,
  createdAt: "2026-12-13T10:00:00.000Z",
  updatedAt: "2026-12-13T10:00:00.000Z",
  status: "Needs Review",
  moderationStatus: "Pending",
  visibility: "private",
  views: 0,
  favorite: false,
  shared: false,
  isSample: false,
  category: "Screening Assignment",
  assignmentId: "assignment-1",
  assignmentTitle: "Personal Introduction",
  tags: [],
};

const envKeys = [
  "CMS_WORDPRESS_URL",
  "CMS_WORDPRESS_USERNAME",
  "CMS_WORDPRESS_APP_PASSWORD",
  "CMS_WORDPRESS_PAGE_STATUS",
  "APPLICATION_BASE_URL",
] as const;
const originalEnv = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));

afterEach(() => {
  vi.unstubAllGlobals();
  for (const key of envKeys) {
    const previous = originalEnv[key];
    if (previous === undefined) delete process.env[key];
    else process.env[key] = previous;
  }
});

describe("WordPress submission synchronization", () => {
  it("creates an idempotent published CMS post without uploading the video file", async () => {
    process.env["CMS_WORDPRESS_URL"] = "https://cms.govenics.com";
    process.env["CMS_WORDPRESS_USERNAME"] = "reviewer";
    process.env["CMS_WORDPRESS_APP_PASSWORD"] = "generated application password";
    process.env["APPLICATION_BASE_URL"] = "https://student.example.test";
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(JSON.stringify([]), { status: 200 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ id: 40, link: "https://cms.govenics.com/student-video-assessment/" }),
          { status: 201 },
        ),
      )
      .mockResolvedValueOnce(new Response(JSON.stringify([]), { status: 200 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ id: 45, link: "https://cms.govenics.com/student/stu-test/" }),
          {
            status: 201,
          },
        ),
      );
    vi.stubGlobal("fetch", fetchMock);

    const result = await syncWordPressSubmission(video);

    expect(result).toEqual({
      synced: true,
      cmsEntryId: "45",
      cmsUrl: "https://cms.govenics.com/student/stu-test/",
    });
    expect(fetchMock).toHaveBeenCalledTimes(4);
    const postRequest = fetchMock.mock.calls[3]?.[1];
    const postBody = JSON.parse(String(postRequest?.body)) as {
      status: string;
      slug: string;
      content: string;
    };
    expect(postBody.status).toBe("publish");
    expect(postBody.slug).toBe("student-student-123");
    expect(postBody.content).toContain("Student &lt;One&gt;");
    expect(postRequest?.headers).toHaveProperty("Authorization");
    expect(postBody.content).not.toContain("submission.webm");
  });

  it("reports missing CMS credentials rather than pretending synchronization succeeded", async () => {
    delete process.env["CMS_WORDPRESS_URL"];
    delete process.env["CMS_WORDPRESS_USERNAME"];
    delete process.env["CMS_WORDPRESS_APP_PASSWORD"];
    const fetchMock = vi.fn<typeof fetch>();
    vi.stubGlobal("fetch", fetchMock);

    const result = await syncWordPressSubmission(video);

    expect(result.synced).toBe(false);
    expect(result.reason).toContain("credentials are not configured");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("handles WordPress REST 400 rest_forbidden_status by reporting exact WP login failure details", async () => {
    process.env["CMS_WORDPRESS_URL"] = "https://cms.govenics.com";
    process.env["CMS_WORDPRESS_USERNAME"] = "campushire";
    process.env["CMS_WORDPRESS_APP_PASSWORD"] = "wrong-password";
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            code: "rest_invalid_param",
            data: { status: 400, details: { status: { code: "rest_forbidden_status" } } },
          }),
          { status: 400 },
        ),
      )
      .mockResolvedValueOnce(new Response("", { status: 200 }))
      .mockResolvedValueOnce(
        new Response(
          '<div class="notice notice-error" id="login_error"><p><strong>Error:</strong> The password you entered for the username <strong>campushire</strong> is incorrect.</p></div>',
          { status: 200 },
        ),
      );
    vi.stubGlobal("fetch", fetchMock);

    const result = await syncWordPressSubmission(video);

    expect(result.synced).toBe(false);
    expect(result.reason).toContain("WordPress CMS rejected the configured credentials");
    expect(result.reason).not.toContain("campushire");
    expect(result.reason).not.toContain("wrong-password");
    expect(result.reason).not.toContain("HTTP 400");
  });

  it("preserves existing cmsMediaId and cmsMediaUrl when re-syncing a submission", async () => {
    process.env["CMS_WORDPRESS_URL"] = "https://cms.govenics.com";
    process.env["CMS_WORDPRESS_USERNAME"] = "reviewer";
    process.env["CMS_WORDPRESS_APP_PASSWORD"] = "app pass";
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify([
            {
              id: 40,
              link: "https://cms.govenics.com/student-video-assessment/",
            },
          ]),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify([
            {
              id: 372,
              link: "https://cms.govenics.com/2026/12/14/student-student-123/",
              content: { raw: `<!-- existing page -->` },
            },
          ]),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            id: 372,
            link: "https://cms.govenics.com/2026/12/14/student-student-123/",
          }),
          { status: 200 },
        ),
      );
    vi.stubGlobal("fetch", fetchMock);

    const result = await syncWordPressSubmission(
      {
        ...video,
        cmsEntryId: "372",
        cmsMediaId: "371",
        cmsMediaUrl: "https://cms.govenics.com/wp-content/uploads/2026/12/sample.mp4",
      },
      { fileBuffer: Buffer.from("fake-mp4") },
    );

    expect(result).toEqual({
      synced: true,
      cmsEntryId: "372",
      cmsUrl: "https://cms.govenics.com/2026/12/14/student-student-123/",
      cmsMediaId: "371",
      cmsMediaUrl: "https://cms.govenics.com/wp-content/uploads/2026/12/sample.mp4",
    });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    const body = JSON.parse(String(fetchMock.mock.calls[2]?.[1]?.body)) as { content: string };
    expect(body.content).toContain(
      "https://cms.govenics.com/wp-content/uploads/2026/12/sample.mp4",
    );
  });

  it("preserves prior videos, avoids duplicate profiles, embeds playable video, and hides PII on multi-video sync", async () => {
    const tmpUsers = path.join(os.tmpdir(), `wp-users-test-${Date.now()}.json`);
    const prevUsersDb = process.env["USERS_DATABASE_FILE"];
    process.env["USERS_DATABASE_FILE"] = tmpUsers;
    process.env["CMS_WORDPRESS_URL"] = "https://cms.govenics.com";
    process.env["CMS_WORDPRESS_USERNAME"] = "reviewer";
    process.env["CMS_WORDPRESS_APP_PASSWORD"] = "app pass";
    process.env["APPLICATION_BASE_URL"] = "https://portal.example.test";

    try {
      const student = createRegisteredUser({
        name: "Pooja Candidate",
        email: "pooja.private@example.test",
        phone: "9988776655",
        applicationNumber: "STU-TEST001",
        organization: "RIT",
        year: "4th Year",
        semester: "Semester 8",
        designation: "Student",
        password: "TempPass123!",
        role: "student",
        userCategory: "student",
      });

      // Step 1: Ensure dedicated WP student page is created without exposing email/phone
      let storedPageContent = "";
      const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
        const url = String(input);
        const method = (init?.method || "GET").toUpperCase();
        if (method === "GET" && url.includes("slug=student-video-assessment")) {
          return new Response(
            JSON.stringify([
              { id: 100, link: "https://cms.govenics.com/student-video-assessment/" },
            ]),
            { status: 200 },
          );
        }
        if (method === "GET" && url.includes("slug=student-stu-test001")) {
          return new Response(
            JSON.stringify(
              storedPageContent
                ? [
                    {
                      id: 205,
                      link: "https://cms.govenics.com/student-video-assessment/student-stu-test001/",
                      content: { raw: storedPageContent },
                    },
                  ]
                : [],
            ),
            { status: 200 },
          );
        }
        if (method === "GET" && url.includes("slug=")) {
          return new Response(JSON.stringify([]), { status: 200 });
        }
        if (method === "GET" && url.includes("/wp-json/wp/v2/pages/205?")) {
          return new Response(
            JSON.stringify({
              id: 205,
              link: "https://cms.govenics.com/student-video-assessment/student-stu-test001/",
              content: { raw: storedPageContent },
            }),
            { status: 200 },
          );
        }
        if (method === "POST" && url.endsWith("/wp-json/wp/v2/pages")) {
          const parsed = JSON.parse(String(init?.body || "{}")) as {
            content?: string;
            parent?: number;
            slug?: string;
          };
          expect(parsed.parent).toBe(100);
          expect(parsed.slug).toBe("student-stu-test001");
          storedPageContent = parsed.content || "";
          return new Response(
            JSON.stringify({
              id: 205,
              link: "https://cms.govenics.com/student-video-assessment/student-stu-test001/",
            }),
            { status: 201 },
          );
        }
        if (method === "POST" && url.endsWith("/wp-json/wp/v2/pages/205")) {
          const parsed = JSON.parse(String(init?.body || "{}")) as { content?: string };
          storedPageContent = parsed.content || "";
          return new Response(
            JSON.stringify({
              id: 205,
              link: "https://cms.govenics.com/student-video-assessment/student-stu-test001/",
            }),
            { status: 200 },
          );
        }
        return new Response(JSON.stringify({}), { status: 404 });
      });
      vi.stubGlobal("fetch", fetchMock);

      const pageRes = await ensureStudentWordPressPage(student);
      expect(pageRes.synced).toBe(true);
      expect(pageRes.cmsEntryId).toBe("205");
      expect(storedPageContent).toContain("<h2>Student Profile</h2>");
      expect(storedPageContent).not.toContain("pooja.private@example.test");
      expect(storedPageContent).not.toContain("9988776655");

      // User record persisted wordpressPageId and wordpressPageUrl cleanly
      const reloaded = findUserById(student.id);
      expect(reloaded?.wordpressPageId).toBe("205");
      expect(reloaded?.wordpressPageUrl).toBe(
        "https://cms.govenics.com/student-video-assessment/student-stu-test001/",
      );

      // Step 2: Sync Video 1 and Video 2 onto the SAME student page
      const res1 = await syncWordPressSubmission({
        ...video,
        id: "vid-001",
        ownerId: student.id,
        applicationNumber: "STU-TEST001",
        author: { id: student.id, name: student.name, email: student.email },
        assignmentId: "assignment-1",
        assignmentTitle: "Personal Introduction & Core Strengths",
        cmsMediaId: "501",
        cmsMediaUrl: "https://cms.govenics.com/wp-content/uploads/2026/12/v1.mp4",
      });
      expect(res1.synced).toBe(true);
      expect(res1.cmsEntryId).toBe("205");

      const res2 = await syncWordPressSubmission({
        ...video,
        id: "vid-002",
        ownerId: student.id,
        applicationNumber: "STU-TEST001",
        author: { id: student.id, name: student.name, email: student.email },
        assignmentId: "assignment-2",
        assignmentTitle: "Technical / Academic Problem & Solution",
        cmsMediaId: "502",
        cmsMediaUrl: "https://cms.govenics.com/wp-content/uploads/2026/12/v2.mp4",
      });
      expect(res2.synced).toBe(true);
      expect(res2.cmsEntryId).toBe("205");

      // Page contains exactly ONE Student Profile heading and BOTH playable videos in order
      expect((storedPageContent.match(/<h2>Student Profile<\/h2>/g) || []).length).toBe(1);
      expect(storedPageContent).toContain('data-submission-id="vid-001"');
      expect(storedPageContent).toContain('data-submission-id="vid-002"');
      expect(storedPageContent).toContain('<video controls playsinline preload="metadata"');
      expect(storedPageContent).toContain(
        "https://cms.govenics.com/wp-content/uploads/2026/12/v1.mp4",
      );
      expect(storedPageContent).toContain(
        "https://cms.govenics.com/wp-content/uploads/2026/12/v2.mp4",
      );
      expect(storedPageContent).toContain("In Progress (2/5 videos)");
      expect(storedPageContent.indexOf("vid-001")).toBeLessThan(
        storedPageContent.indexOf("vid-002"),
      );

      // Step 3: Publishing an older video must not undo a corrected application number
      updateRegisteredUser(student.id, { applicationNumber: "STU-FIXED01" });
      const res3 = await syncWordPressSubmission({
        ...video,
        id: "vid-001",
        ownerId: student.id,
        applicationNumber: "STU-TEST001",
        author: { id: student.id, name: student.name, email: student.email },
        submissionStatus: "Approved",
      });
      expect(res3.synced).toBe(true);
      expect(findUserById(student.id)?.applicationNumber).toBe("STU-FIXED01");
      expect(storedPageContent).toContain("STU-FIXED01");
    } finally {
      if (prevUsersDb === undefined) delete process.env["USERS_DATABASE_FILE"];
      else process.env["USERS_DATABASE_FILE"] = prevUsersDb;
      if (fs.existsSync(tmpUsers)) fs.unlinkSync(tmpUsers);
    }
  });
});
