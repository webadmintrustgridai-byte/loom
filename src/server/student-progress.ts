import { SCREENING_ASSIGNMENTS } from "../lib/assignments";
import { listVideos } from "./db";
import type { VideoRecord } from "./types";
import { listRegisteredUsers } from "./users";

export type TopicStatus = "Completed" | "Processing" | "Failed" | "Rejected";

export type StudentProgress = {
  id: string;
  name: string;
  email: string;
  phone: string;
  applicationNumber?: string;
  wordpressPageUrl?: string;
  createdAt: string;
  completedCount: number;
  totalAssignments: number;
  overallStatus: "Completed" | "In Progress" | "Pending";
  /** Only topics the student has sent a video for. */
  assignments: Record<
    string,
    {
      status: TopicStatus;
      videoId: string;
      durationSec: number;
      createdAt: string;
      submissionMethod?: "recorded" | "uploaded";
    }
  >;
};

const STAFF_ROLES = ["super_admin", "admin", "reviewer", "moderator"];

/** The same rule students see: a video is done once WordPress has confirmed it. */
function isDelivered(video: VideoRecord): boolean {
  return video.cmsSyncStatus === "synced" && Boolean(video.cmsMediaId);
}

function topicStatus(video: VideoRecord): TopicStatus {
  const state = (video.status || "").toLowerCase();
  if (state === "rejected") return "Rejected";
  if (isDelivered(video)) return "Completed";
  const cms = video.cmsSyncStatus || "pending";
  return state === "failed" || cms !== "pending" ? "Failed" : "Processing";
}

/** One small row per student, because a whole year of students has to fit in one response. */
export function summarizeStudentProgress() {
  const byOwner = new Map<string, VideoRecord[]>();
  const byCandidate = new Map<string, VideoRecord[]>();
  const byEmail = new Map<string, VideoRecord[]>();
  const push = (map: Map<string, VideoRecord[]>, key: string | undefined, video: VideoRecord) => {
    const clean = (key || "").trim();
    if (!clean) return;
    const list = map.get(clean);
    if (list) list.push(video);
    else map.set(clean, [video]);
  };
  for (const video of listVideos()) {
    if (video.supersededBy || video.isSample) continue;
    push(byOwner, video.ownerId || video.author?.id, video);
    push(byCandidate, video.candidateId || video.author?.candidateId, video);
    push(byEmail, (video.author?.email || "").toLowerCase(), video);
  }

  const students = listRegisteredUsers()
    .filter(
      (user) =>
        !STAFF_ROLES.includes(user.role) &&
        user.userCategory !== "super_admin" &&
        user.userCategory !== "reviewer",
    )
    .map<StudentProgress>((student) => {
      const seenVideoIds = new Set<string>();
      const videos: VideoRecord[] = [];
      for (const list of [
        byOwner.get(student.id) ?? [],
        student.candidateId ? (byCandidate.get(student.candidateId) ?? []) : [],
        byEmail.get(student.email.trim().toLowerCase()) ?? [],
      ]) {
        for (const vid of list) {
          if (seenVideoIds.has(vid.id)) continue;
          seenVideoIds.add(vid.id);
          videos.push(vid);
        }
      }
      const assignments: StudentProgress["assignments"] = {};
      let completedCount = 0;
      for (const { id, title } of SCREENING_ASSIGNMENTS) {
        const video =
          videos.find((item) => item.assignmentId === id) ??
          // Videos from before topics were recorded are matched by their title.
          videos.find(
            (item) =>
              !item.assignmentId &&
              (item.title.toLowerCase().includes(title.toLowerCase()) ||
                item.category.toLowerCase() === title.toLowerCase()),
          );
        if (!video) continue;
        if (isDelivered(video)) completedCount += 1;
        assignments[id] = {
          status: topicStatus(video),
          videoId: video.id,
          durationSec: video.durationSec ?? 0,
          createdAt: video.createdAt,
          ...(video.submissionMethod ? { submissionMethod: video.submissionMethod } : {}),
        };
      }
      return {
        id: student.id,
        name: student.name,
        email: student.email,
        phone: student.phone,
        ...(student.applicationNumber ? { applicationNumber: student.applicationNumber } : {}),
        ...(student.wordpressPageUrl ? { wordpressPageUrl: student.wordpressPageUrl } : {}),
        createdAt: student.createdAt,
        completedCount,
        totalAssignments: SCREENING_ASSIGNMENTS.length,
        overallStatus:
          completedCount === SCREENING_ASSIGNMENTS.length
            ? "Completed"
            : Object.keys(assignments).length > 0
              ? "In Progress"
              : "Pending",
        assignments,
      };
    });

  return {
    stats: {
      totalStudents: students.length,
      totalExpectedSubmissions: students.length * SCREENING_ASSIGNMENTS.length,
      completedAssignments: students.reduce((sum, student) => sum + student.completedCount, 0),
      completedStudents: students.filter((student) => student.overallStatus === "Completed").length,
    },
    students,
  };
}
