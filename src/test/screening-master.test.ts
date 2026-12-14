// @vitest-environment node

import { describe, expect, it } from "vitest";
import { handleApiRequest } from "@/server/api";
import { calculateSpeechAnalytics } from "@/server/transcription";
import {
  MAX_ASSIGNMENT_DURATION_SEC,
  MIN_ASSIGNMENT_DURATION_SEC,
  SCREENING_ASSIGNMENTS,
} from "@/lib/assignments";

function validWebmBytes(size = 2048) {
  const bytes = new Uint8Array(size);
  bytes.set([0x1a, 0x45, 0xdf, 0xa3]);
  return bytes;
}

describe("TRUSTGRID Complete College Internship Screening Master E2E (Module 10)", () => {
  it("verifies five assessment topics, 2–3 minute limits, question timing, and Speech Analytics formulas", () => {
    expect(SCREENING_ASSIGNMENTS).toHaveLength(5);
    expect(SCREENING_ASSIGNMENTS.map((a) => a.title)).toEqual([
      "Personal Introduction & Core Strengths",
      "Technical / Academic Problem & Solution",
      "Personal / Team Adversity & Resilience",
      "Long-Term Career Vision – 5, 10 & 20 Years",
      "Social Cause & Tech-Driven Impact",
    ]);
    for (const a of SCREENING_ASSIGNMENTS) {
      expect(a.minDurationSec).toBe(120);
      expect(MIN_ASSIGNMENT_DURATION_SEC).toBe(120);
      expect(a.maxDurationSec).toBe(180);
      expect(MAX_ASSIGNMENT_DURATION_SEC).toBe(180);
      expect(a.sections.length).toBe(3);
    }
    expect(
      SCREENING_ASSIGNMENTS.map((assignment) =>
        assignment.sections.map((section) => section.durationLabel),
      ),
    ).toEqual([
      ["60 seconds", "60 seconds", "60 seconds"],
      ["45 seconds", "75 seconds", "60 seconds"],
      ["45 seconds", "90 seconds", "45 seconds"],
      ["60 seconds", "60 seconds", "60 seconds"],
      ["45 seconds", "90 seconds", "45 seconds"],
    ]);

    // Exact formula check: 12 words, 2 sentences, 60s duration -> 6 avg W/S, 12 WPM
    const metrics = calculateSpeechAnalytics(
      [
        { time: 0, text: "I studied engineering at Ramco Institute." },
        { time: 10, text: "I enjoy building reliable AI systems." },
      ],
      60,
    );
    expect(metrics.totalWords).toBe(12);
    expect(metrics.totalSentences).toBe(2);
    expect(metrics.avgWordsPerSentence).toBe(6);
    expect(metrics.speakingDurationSec).toBe(60);
    expect(metrics.wordsPerMinute).toBe(12);
    expect(metrics.disclaimer.toLowerCase()).toContain("do not determine personality");

    // Empty audio / no speech check
    const emptyMetrics = calculateSpeechAnalytics([], 30);
    expect(emptyMetrics.totalWords).toBe(0);
    expect(emptyMetrics.totalSentences).toBe(0);
    expect(emptyMetrics.avgWordsPerSentence).toBe(0);
    expect(emptyMetrics.wordsPerMinute).toBe(0);
  });

  it("runs full 2-student + 1-Super-Admin screening workflow with CMS storage, URL sharing, and RBAC security", async () => {
    const ts = Date.now();
    const s1Email = `student1.${ts}@rit.edu`;
    const s2Email = `student2.${ts}@rit.edu`;

    // TEST 1: Register Student 1 & Student 2
    const reg1 = await handleApiRequest(
      new Request("http://localhost/api/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "Student One",
          email: s1Email,
          phone: "+91 90000 00001",
          password: "Student1Pass!",
          confirmPassword: "Student1Pass!",
          role: "creator",
          userCategory: "direct_user",
        }),
      }),
    );
    expect(reg1.status).toBe(201);
    const s1 = ((await reg1.json()) as { user: { id: string } }).user;

    const reg2 = await handleApiRequest(
      new Request("http://localhost/api/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "Student Two",
          email: s2Email,
          phone: "+91 90000 00002",
          password: "Student2Pass!",
          confirmPassword: "Student2Pass!",
          role: "creator",
          userCategory: "direct_user",
        }),
      }),
    );
    expect(reg2.status).toBe(201);
    const s2 = ((await reg2.json()) as { user: { id: string } }).user;

    // Login & Logout check for Student 1
    const login1 = await handleApiRequest(
      new Request("http://localhost/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: s1Email, password: "Student1Pass!" }),
      }),
    );
    expect(login1.status).toBe(200);
    const s1Cookie = (login1.headers.get("set-cookie") || "").split(";")[0] || "";
    expect(s1Cookie).toContain("loom_session=");

    // TEST 3 & 4: Student 1 submits each of the five private assessments.
    const createdVideoIds: Array<{ id: string; ownerId: string }> = [];
    let s1PrivateVideoId = "";

    for (let i = 0; i < SCREENING_ASSIGNMENTS.length; i++) {
      const a = SCREENING_ASSIGNMENTS[i]!;
      const fd = new FormData();
      fd.append("file", new Blob([validWebmBytes()], { type: "video/webm" }), `${a.id}.webm`);
      fd.append("title", `${a.title} — Student One`);
      fd.append("assignmentId", a.id);
      fd.append("assignmentTitle", a.title);
      fd.append("durationSec", "120");
      fd.append("visibility", "public");
      fd.append("autoTranscribe", "false");
      fd.append("consent", "true");

      if (i === 0) {
        const tooShort = new FormData();
        tooShort.append(
          "file",
          new Blob(["short-video"], { type: "video/webm" }),
          `${a.id}-short.webm`,
        );
        tooShort.append("assignmentId", a.id);
        tooShort.append("durationSec", "119");
        tooShort.append("consent", "true");
        const shortResponse = await handleApiRequest(
          new Request("http://localhost/api/videos/upload", {
            method: "POST",
            headers: { cookie: s1Cookie },
            body: tooShort,
          }),
        );
        expect(shortResponse.status).toBe(400);

        const tooLong = new FormData();
        tooLong.append(
          "file",
          new Blob(["long-video"], { type: "video/webm" }),
          `${a.id}-long.webm`,
        );
        tooLong.append("assignmentId", a.id);
        tooLong.append("durationSec", "181");
        tooLong.append("consent", "true");
        const longResponse = await handleApiRequest(
          new Request("http://localhost/api/videos/upload", {
            method: "POST",
            headers: { cookie: s1Cookie },
            body: tooLong,
          }),
        );
        expect(longResponse.status).toBe(400);
      }

      const upRes = await handleApiRequest(
        new Request("http://localhost/api/videos/upload", {
          method: "POST",
          headers: { cookie: s1Cookie },
          body: fd,
        }),
      );
      expect(upRes.status).toBe(201);
      const upJson = (await upRes.json()) as {
        video: {
          id: string;
          assignmentId: string;
          assignmentTitle: string;
          cmsUrl: string;
          visibility?: string;
        };
        playbackUrl: string;
      };
      expect(upJson.video.assignmentId).toBe(a.id);
      expect(upJson.video.assignmentTitle).toBe(a.title);
      expect(upJson.video.cmsUrl).toBe(`/videos/${upJson.video.id}`);
      expect(upJson.video.visibility).toBe("private");
      createdVideoIds.push({ id: upJson.video.id, ownerId: s1.id });
      if (i === 0) s1PrivateVideoId = upJson.video.id;
    }

    // Student 2 submits only Assignment 1 (leaving 3 pending)
    const fd2 = new FormData();
    fd2.append("file", new Blob([validWebmBytes()], { type: "video/webm" }), "s2-a1.webm");
    fd2.append("title", "Personal Introduction & Core Strengths — Student Two");
    fd2.append("assignmentId", "assignment-1");
    fd2.append("assignmentTitle", "Personal Introduction & Core Strengths");
    fd2.append("durationSec", "120");
    fd2.append("visibility", "public");
    fd2.append("autoTranscribe", "false");
    fd2.append("consent", "true");

    const s2Up = await handleApiRequest(
      new Request("http://localhost/api/videos/upload", {
        method: "POST",
        headers: { "x-user-id": s2.id },
        body: fd2,
      }),
    );
    expect(s2Up.status).toBe(201);
    const s2VideoId = ((await s2Up.json()) as { video: { id: string } }).video.id;
    createdVideoIds.push({ id: s2VideoId, ownerId: s2.id });

    // Assessment videos remain private even when the client requests public visibility.
    const openPrivUnauth = await handleApiRequest(
      new Request(`http://localhost/api/videos/${s1PrivateVideoId}`, { method: "GET" }),
    );
    expect(openPrivUnauth.status).toBe(403);

    // Student 1 cannot view Student 2's private video (403)
    const crossStudentRes = await handleApiRequest(
      new Request(`http://localhost/api/videos/${s2VideoId}`, {
        method: "GET",
        headers: { "x-user-id": s1.id },
      }),
    );
    expect(crossStudentRes.status).toBe(403);

    // Student cannot access Super Admin screening summary (403)
    const studentAdminRes = await handleApiRequest(
      new Request("http://localhost/api/admin/screening-summary", {
        method: "GET",
        headers: { "x-user-id": s1.id },
      }),
    );
    expect(studentAdminRes.status).toBe(403);

    // TEST 7: Super Admin Login & Screening Summary across both students
    const adminLogin = await handleApiRequest(
      new Request("http://localhost/api/auth/demo", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ role: "admin", email: "admin@loomstudio.io", name: "Ruba" }),
      }),
    );
    expect(adminLogin.status).toBe(200);
    const adminCookie = (adminLogin.headers.get("set-cookie") || "").split(";")[0] || "";

    const summaryRes = await handleApiRequest(
      new Request("http://localhost/api/admin/screening-summary", {
        method: "GET",
        headers: { cookie: adminCookie },
      }),
    );
    expect(summaryRes.status).toBe(200);
    const summary = (await summaryRes.json()) as {
      stats: {
        totalStudents: number;
        totalExpectedSubmissions: number;
        totalSubmissions: number;
        completedAssignments: number;
        completedStudents: number;
        pendingAssignments: number;
      };
      students: Array<{
        id: string;
        completedCount: number;
        overallStatus: string;
        assignments: Record<string, { status: string; videoId?: string }>;
      }>;
      videos: Array<{
        ownerId: string;
        assignmentId?: string;
        cmsMediaId?: string;
      }>;
    };

    expect(summary.stats.totalStudents).toBeGreaterThanOrEqual(2);
    expect(summary.stats.totalExpectedSubmissions).toBe(summary.stats.totalStudents * 5);
    const st1Row = summary.students.find((s) => s.id === s1.id);
    const st2Row = summary.students.find((s) => s.id === s2.id);
    const expectedS1Completed = summary.videos.filter(
      (video) => video.ownerId === s1.id && video.assignmentId && video.cmsMediaId,
    ).length;
    const expectedS2Completed = summary.videos.filter(
      (video) => video.ownerId === s2.id && video.assignmentId && video.cmsMediaId,
    ).length;
    expect(st1Row?.completedCount).toBe(expectedS1Completed);
    expect(st2Row?.completedCount).toBe(expectedS2Completed);
    expect(st2Row?.overallStatus).toBe("In Progress");
    expect(st2Row?.assignments["assignment-2"]?.status).toBe("Pending");
    expect(st2Row?.assignments["assignment-5"]?.status).toBe("Pending");

    // Cleanup test videos
    for (const item of createdVideoIds) {
      await handleApiRequest(
        new Request(`http://localhost/api/videos/${item.id}`, {
          method: "DELETE",
          headers: { "x-user-id": item.ownerId },
        }),
      );
    }
  });
});
