// @vitest-environment node

import { afterEach, describe, expect, it, vi } from "vitest";
import type { VideoRecord } from "@/server/types";
import { syncWordPressSubmission } from "@/server/wordpress";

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

describe("private WordPress submission synchronization", () => {
  it("creates an idempotent private CMS post without uploading the video file", async () => {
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
        new Response(JSON.stringify({ id: 45, link: "https://cms.govenics.com/student/stu-test/" }), {
          status: 201,
        }),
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
    expect(postBody.status).toBe("private");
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
});
