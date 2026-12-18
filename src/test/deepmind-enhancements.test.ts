// @vitest-environment node
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  drawCameraWithEffects,
  PersonSegmenter,
} from "@/lib/studio-effects";
import {
  fitAspectDimensions,
  getTargetBitrates,
  pickSupportedRecorderMimeType,
} from "@/lib/use-recorder";
import { handleApiRequest } from "@/server/api";
import { createSessionToken } from "@/server/auth";
import {
  buildCandidateSubmissionsCsv,
  CANDIDATE_CSV_FILENAME,
  CANDIDATE_CSV_HEADERS,
  fetchCentralStudentContacts,
} from "@/server/candidate-csv";
import { resetRateLimitsForTests } from "@/server/security";
import { searchAndFilterSubmissions } from "@/server/submissions";
import { createRegisteredUser, upsertCentralStudentUserRecord } from "@/server/users";
import { buildMp4, videoFile } from "./helpers";

const ORIGIN = "https://loom-flame-alpha.vercel.app";

async function callApi(
  method: string,
  path: string,
  options: {
    headers?: Record<string, string>;
    body?: FormData | Record<string, unknown>;
  } = {},
) {
  const isForm = options.body instanceof FormData;
  const headers: Record<string, string> = {
    origin: ORIGIN,
    ...options.headers,
  };
  if (options.body && !isForm) {
    headers["content-type"] = "application/json";
  }
  return handleApiRequest(
    new Request(`${ORIGIN}${path}`, {
      method,
      headers,
      ...(options.body
        ? {
            body: isForm ? (options.body as FormData) : JSON.stringify(options.body),
          }
        : {}),
    }),
  );
}

describe("DeepMind recording quality & aspect ratio helpers", () => {
  it("configures 4-8 Mbps video bitrate for 1080p and 2.5-5 Mbps for 720p with ~128 Kbps audio", () => {
    const fhd = getTargetBitrates(1080);
    expect(fhd.videoBitsPerSecond).toBeGreaterThanOrEqual(4_000_000);
    expect(fhd.videoBitsPerSecond).toBeLessThanOrEqual(8_000_000);
    expect(fhd.audioBitsPerSecond).toBe(128_000);

    const hd = getTargetBitrates(720);
    expect(hd.videoBitsPerSecond).toBeGreaterThanOrEqual(2_500_000);
    expect(hd.videoBitsPerSecond).toBeLessThanOrEqual(5_000_000);
    expect(hd.audioBitsPerSecond).toBe(128_000);
  });

  it("preserves resolution and aspect ratio cleanly across landscape and portrait sources", () => {
    expect(fitAspectDimensions(1920, 1080, 1920, 1080)).toEqual({ width: 1920, height: 1080 });
    expect(fitAspectDimensions(720, 1280, 1920, 1080)).toEqual({ width: 608, height: 1080 });
    expect(fitAspectDimensions(1280, 720, 1280, 720)).toEqual({ width: 1280, height: 720 });
  });

  it("handles MediaRecorder codec probe safely even when MediaRecorder is unavailable", () => {
    expect(pickSupportedRecorderMimeType(false)).toBe("");
  });

  it("uses light theme gradient fallback for custom RIT background mode and embeds RIT_background.png when loaded", () => {
    const gradientStops: string[] = [];
    const drawImageCalls: unknown[][] = [];
    const ctx = {
      fillStyle: "",
      shadowColor: "",
      shadowBlur: 0,
      save: vi.fn(),
      restore: vi.fn(),
      beginPath: vi.fn(),
      closePath: vi.fn(),
      ellipse: vi.fn(),
      clip: vi.fn(),
      fillRect: vi.fn(),
      drawImage: vi.fn((...args: unknown[]) => drawImageCalls.push(args)),
      createLinearGradient: vi.fn(() => ({
        addColorStop: vi.fn((_stop: number, color: string) => {
          gradientStops.push(color);
        }),
      })),
    } as unknown as CanvasRenderingContext2D;

    const camVid = { videoWidth: 1920, videoHeight: 1080, readyState: 4 } as HTMLVideoElement;
    const ritSettings = {
      mode: "custom" as const,
      presetId: "glacier-studio",
      customImageUrl: "/RIT_background.png",
      blurPx: 14,
      defaultMode: "custom" as const,
      defaultPresetId: "glacier-studio",
      defaultCustomImageUrl: "/RIT_background.png",
    };

    // Unloaded custom image still uses the bright light gradient, never dark studio green
    drawCameraWithEffects(ctx, camVid, 0, 0, 1920, 1080, ritSettings, null, null, 0);
    expect(gradientStops).toEqual(["#f8fafc", "#eef2ff", "#e2e8f0"]);

    // Loaded RIT background image is drawn behind presenter
    drawImageCalls.length = 0;
    const ritImg = {
      complete: true,
      naturalWidth: 1920,
      naturalHeight: 1080,
    } as unknown as HTMLImageElement;
    drawCameraWithEffects(ctx, camVid, 0, 0, 1920, 1080, ritSettings, ritImg, null, 16);
    expect(drawImageCalls[0]?.[0]).toBe(ritImg);

    const seg = new PersonSegmenter();
    expect(seg.extractForegroundCanvas(camVid, 0, 0, 1920, 1080, 1920, 1080, 0)).toBeNull();
  });
});

describe("DeepMind submissions persistence & admin candidate CSV export", () => {
  let adminHeaders: Record<string, string>;
  let studentHeaders: Record<string, string>;
  let candidateAId: string;
  let candidateZId: string;

  beforeAll(() => {
    const adminUser = createRegisteredUser({
      name: "Super Admin Tester",
      email: `superadmin.csv.${Date.now()}@trustgrid.ai`,
      phone: "9999999999",
      organization: "TRUSTGRID",
      designation: "Super Administrator",
      password: "AdminPassword123!",
      role: "super_admin",
      userCategory: "super_admin",
    });
    adminHeaders = {
      Authorization: `Bearer ${createSessionToken(adminUser.id, adminUser.name, "admin")}`,
    };

    const studentZ = upsertCentralStudentUserRecord({
      id: `user-zara-csv-${Date.now()}`,
      candidateId: "CAND-ZARA-001",
      name: "Zara Student",
      email: `zara.csv.${Date.now()}@example.edu`,
      phone: "9000011111",
    });
    if (!studentZ) throw new Error("Failed to create studentZ fixture");
    candidateZId = studentZ.id;
    studentHeaders = {
      Authorization: `Bearer ${createSessionToken(studentZ.id, studentZ.name, "student")}`,
    };

    const studentA = upsertCentralStudentUserRecord({
      id: `user-alice-csv-${Date.now()}`,
      candidateId: "CAND-ALICE-002",
      name: "Alice Student",
      email: `alice.csv.${Date.now()}@example.edu`,
      phone: "9000022222",
    });
    if (!studentA) throw new Error("Failed to create studentA fixture");
    candidateAId = studentA.id;
  });

  beforeEach(() => resetRateLimitsForTests());

  it("saves submitted video immediately, prevents duplicate topic submissions, and lists uploadLimitBytes", async () => {
    const form = new FormData();
    form.append("file", videoFile(buildMp4(150), "intro.mp4", "video/mp4"));
    form.append("assignmentId", "assignment-1");
    form.append("title", "Introduction");
    form.append("consent", "true");
    form.append("autoTranscribe", "false");

    const submitRes = await callApi("POST", "/api/student/submissions", {
      headers: studentHeaders,
      body: form,
    });
    expect(submitRes.status).toBe(201);
    const created = (await submitRes.json()) as {
      submission: {
        submissionId: string;
        videoId: string;
        assignmentId: string;
        playbackUrl: string;
      };
    };
    expect(created.submission.assignmentId).toBe("assignment-1");
    expect(created.submission.playbackUrl).toContain(`/api/videos/${created.submission.videoId}/playback`);

    // Duplicate topic upload is rejected.
    const dupForm = new FormData();
    dupForm.append("file", videoFile(buildMp4(150), "intro-dup.mp4", "video/mp4"));
    dupForm.append("assignmentId", "assignment-1");
    dupForm.append("consent", "true");
    const dupRes = await callApi("POST", "/api/student/submissions", {
      headers: studentHeaders,
      body: dupForm,
    });
    expect(dupRes.status).toBe(409);

    // Appears in GET /api/student/submissions with full upload limit.
    const listRes = await callApi("GET", "/api/student/submissions", {
      headers: studentHeaders,
    });
    expect(listRes.status).toBe(200);
    const listJson = (await listRes.json()) as {
      submissions: Array<{ submissionId: string; assignmentId: string }>;
      uploadLimitBytes: number;
    };
    expect(listJson.uploadLimitBytes).toBe(500 * 1024 * 1024);
    expect(listJson.submissions.some((s) => s.submissionId === created.submission.submissionId)).toBe(
      true,
    );

    // Candidate ID lookup matches submissions across candidateId or studentId.
    const byCandId = searchAndFilterSubmissions({ candidateId: "CAND-ZARA-001" });
    expect(byCandId.some((s) => s.submissionId === created.submission.submissionId)).toBe(true);
    expect(candidateAId).toBeTruthy();
    expect(candidateZId).toBeTruthy();
  });

  it("restricts CSV download to admins, exports all 13 exact headers sorted alphabetically with no secrets or tokens", async () => {
    const anonRes = await callApi("GET", "/api/admin/candidates/export-csv");
    expect(anonRes.status).toBe(401);

    const studentForbidden = await callApi("GET", "/api/admin/candidates/export-csv", {
      headers: studentHeaders,
    });
    expect(studentForbidden.status).toBe(403);

    const adminRes = await callApi("GET", "/api/admin/candidates/export-csv", {
      headers: adminHeaders,
    });
    expect(adminRes.status).toBe(200);
    expect(adminRes.headers.get("content-type")).toContain("text/csv");
    expect(adminRes.headers.get("content-disposition")).toContain(CANDIDATE_CSV_FILENAME);

    const csvText = await adminRes.text();
    const lines = csvText.trim().split(/\r?\n/);
    expect(lines[0]).toBe(CANDIDATE_CSV_HEADERS.map((h) => `"${h}"`).join(","));
    expect(csvText).not.toContain("?token=");
    expect(csvText).not.toContain("AdminPassword123!");
    expect(csvText).not.toContain("StudentPassword123!");

    const aliceIdx = lines.findIndex((line) => line.includes('"Alice Student"'));
    const zaraIdx = lines.findIndex((line) => line.includes('"Zara Student"'));
    expect(aliceIdx).toBeGreaterThan(0);
    expect(zaraIdx).toBeGreaterThan(aliceIdx);
    expect(lines[aliceIdx]).toContain('"Pending"');
    expect(lines[zaraIdx]).toContain('"In Progress"');
    expect(lines[zaraIdx]).toContain(`${ORIGIN}/api/videos/`);
  });

  it("deduplicates merged Supabase contacts + portal users and maps Video 1-5 and DOB accurately", () => {
    const csv = buildCandidateSubmissionsCsv({
      appOrigin: ORIGIN,
      contacts: [
        {
          id: "UUID-CAND-2",
          full_name: "Beta Candidate",
          email: "beta@example.edu",
          mobile_number: "9876543210",
          date_of_birth: "2005-09-14",
        },
      ],
      users: [
        {
          id: "user-beta",
          candidateId: "UUID-CAND-2",
          name: "Beta Candidate",
          email: "BETA@example.edu",
          phone: "9876543210",
          organization: "TRUSTGRID",
          designation: "Candidate",
          accountStatus: "active",
          role: "student",
          userCategory: "student",
          createdAt: "2026-12-01T00:00:00.000Z",
          updatedAt: "2026-12-01T00:00:00.000Z",
        },
        {
          id: "user-alpha",
          candidateId: "UUID-CAND-1",
          name: "Alpha Candidate",
          email: "alpha@example.edu",
          phone: "9123456789",
          organization: "TRUSTGRID",
          designation: "Candidate",
          accountStatus: "active",
          role: "student",
          userCategory: "student",
          createdAt: "2026-12-01T00:00:00.000Z",
          updatedAt: "2026-12-01T00:00:00.000Z",
        },
      ],
      videos: [
        {
          id: "vid-b-3",
          title: "Video 3",
          description: "",
          tags: [],
          assignmentId: "assignment-3",
          ownerId: "user-beta",
          candidateId: "UUID-CAND-2",
          author: {
            id: "user-beta",
            name: "Beta Candidate",
            email: "beta@example.edu",
            avatar: "BC",
            role: "student",
          },
          originalFilename: "video-3.mp4",
          storageKey: "videos/vid-b-3.mp4",
          mimeType: "video/mp4",
          fileSize: 1024,
          durationSec: 150,
          hue: 220,
          createdAt: "2026-12-18T09:00:00.000Z",
          updatedAt: "2026-12-18T09:00:00.000Z",
          status: "Published",
          moderationStatus: "Pending",
          visibility: "private",
          views: 0,
          favorite: false,
          shared: false,
          isSample: false,
          category: "Assessment",
          chapters: [],
          transcript: [],
          transcriptionStatus: "Not Started",
          transcriptionLanguage: "en",
          comments: [],
        },
      ],
      submissions: [],
    });

    const rows = csv.split(/\r?\n/);
    expect(rows).toHaveLength(3); // 1 header + 2 deduplicated candidates
    expect(rows[1]).toContain('"Alpha Candidate"');
    expect(rows[1]).toContain(',"0","Pending",""');
    expect(rows[2]).toContain('"Beta Candidate"');
    expect(rows[2]).toContain('"2005-09-14"');
    expect(rows[2]).toContain(
      `"","","${ORIGIN}/api/videos/vid-b-3/playback","","","1","In Progress","2026-12-18T09:00:00.000Z"`,
    );
    expect(csv).not.toContain("secret-hash");
  });

  it("parses Supabase Response from centralSupabaseAdminRequest in fetchCentralStudentContacts", async () => {
    vi.stubEnv("CENTRAL_AUTH_ENABLED", "true");
    vi.stubEnv("SUPABASE_URL", "https://supabase.test");
    vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", "publishable-test-key");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service-role-test");

    const mockFetch = vi.fn(async () =>
      new Response(
        JSON.stringify([
          {
            id: "cand-1",
            full_name: "JANE GRACY",
            email: "jane@example.com",
            mobile_number: "7845072426",
            date_of_birth: "2005-09-14",
          },
        ]),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );
    vi.stubGlobal("fetch", mockFetch);

    try {
      const contacts = await fetchCentralStudentContacts();
      expect(contacts).toHaveLength(1);
      expect(contacts[0]?.date_of_birth).toBe("2005-09-14");
      expect(mockFetch).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });
});
