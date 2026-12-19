import { SCREENING_ASSIGNMENTS } from "../lib/assignments";
import { CANDIDATE_CSV_FILENAME, toCsv } from "../lib/csv";
import { centralSupabaseAdminRequest, isCentralAuthEnabled } from "./central-auth";
import { resolvePublicBaseUrl } from "./sheets";
import type { SubmissionRecord, VideoRecord } from "./types";
import { getEffectivePortalRole, type SafeUserProfile } from "./users";

export { CANDIDATE_CSV_FILENAME };

export const CANDIDATE_CSV_HEADERS = [
  "Candidate ID",
  "Candidate Name",
  "Email ID",
  "Mobile Number",
  "Date of Birth",
  "Video 1 Link",
  "Video 2 Link",
  "Video 3 Link",
  "Video 4 Link",
  "Video 5 Link",
  "Total Videos Submitted",
  "Submission Status",
  "Last Submission Date",
] as const;

export interface CentralStudentContactRow {
  id: string;
  full_name?: string | null;
  email?: string | null;
  mobile_number?: string | null;
  date_of_birth?: string | null;
  legacy_portal_user_id?: string | null;
  created_at?: string | null;
  account_status?: string | null;
}

export async function fetchCentralStudentContacts(): Promise<CentralStudentContactRow[]> {
  if (!isCentralAuthEnabled()) return [];
  try {
    const query = new URLSearchParams({
      select:
        "id,full_name,email,mobile_number,date_of_birth,legacy_portal_user_id,created_at,account_status",
      order: "full_name.asc",
      limit: "2000",
    });
    const response = await centralSupabaseAdminRequest(
      `/rest/v1/student_contacts?${query.toString()}`,
      {
        method: "GET",
      },
    );
    if (!response.ok) return [];
    const rows: unknown = await response.json();
    return Array.isArray(rows) ? (rows as CentralStudentContactRow[]) : [];
  } catch {
    return [];
  }
}

export type EnrichedPortalUser = SafeUserProfile & {
  dateOfBirth?: string | undefined;
};

export function mergeUsersWithCentralContacts(
  users: SafeUserProfile[],
  contacts: CentralStudentContactRow[],
): EnrichedPortalUser[] {
  if (!contacts.length) return users;
  const byEmail = new Map<string, CentralStudentContactRow>();
  const byLegacyId = new Map<string, CentralStudentContactRow>();
  for (const contact of contacts) {
    if ((contact.account_status || "").toLowerCase() === "deleted") continue;
    const email = normalizeEmail(contact.email);
    if (email && !byEmail.has(email)) byEmail.set(email, contact);
    const legacyId = String(contact.legacy_portal_user_id || "").trim();
    if (legacyId && !byLegacyId.has(legacyId)) byLegacyId.set(legacyId, contact);
  }
  return users.map((user): EnrichedPortalUser => {
    const email = normalizeEmail(user.email);
    const contact = (email ? byEmail.get(email) : undefined) ?? byLegacyId.get(user.id);
    if (!contact) return user;
    const resolvedCandidateId = user.candidateId || contact.id || undefined;
    const resolvedDob = contact.date_of_birth || undefined;
    return {
      ...user,
      ...(resolvedCandidateId ? { candidateId: resolvedCandidateId } : {}),
      name: user.name || contact.full_name || user.email,
      phone: user.phone || contact.mobile_number || "",
      ...(resolvedDob ? { dateOfBirth: resolvedDob } : {}),
    };
  });
}

interface CandidateMergeEntry {
  candidateId: string;
  name: string;
  email: string;
  emailLower: string;
  phone: string;
  dateOfBirth: string;
  matchIds: Set<string>;
}

function normalizeEmail(value: string | null | undefined): string {
  return String(value || "")
    .trim()
    .toLowerCase();
}

function sanitizeAdminVideoLink(
  videoId: string,
  baseOrigin: string,
  fallbackOrigin: string,
): string {
  const cleanOrigin = (baseOrigin || fallbackOrigin || "").replace(/\/+$/, "");
  const path = `/api/videos/${encodeURIComponent(videoId)}/playback`;
  return cleanOrigin ? `${cleanOrigin}${path}` : path;
}

export function buildCandidateSubmissionsCsv(params: {
  users: SafeUserProfile[];
  videos: VideoRecord[];
  submissions: SubmissionRecord[];
  contacts?: CentralStudentContactRow[];
  appOrigin?: string;
}): string {
  const { users, videos, submissions, contacts = [], appOrigin = "" } = params;
  const resolvedOrigin = resolvePublicBaseUrl(appOrigin);

  const byKey = new Map<string, CandidateMergeEntry>();
  const idToKey = new Map<string, string>();
  const emailToKey = new Map<string, string>();

  const registerAliases = (key: string, entry: CandidateMergeEntry) => {
    if (entry.emailLower) emailToKey.set(entry.emailLower, key);
    for (const id of entry.matchIds) {
      if (id) idToKey.set(id, key);
    }
  };

  for (const contact of contacts) {
    if ((contact.account_status || "").toLowerCase() === "deleted") continue;
    const emailRaw = String(contact.email || "").trim();
    const emailLower = normalizeEmail(emailRaw);
    const contactId = String(contact.id || "").trim();
    const legacyId = String(contact.legacy_portal_user_id || "").trim();
    const existingKey =
      (emailLower && emailToKey.get(emailLower)) ||
      (contactId && idToKey.get(contactId)) ||
      (legacyId && idToKey.get(legacyId));

    const matchIds = new Set<string>([contactId, legacyId].filter(Boolean));
    if (existingKey && byKey.has(existingKey)) {
      const current = byKey.get(existingKey)!;
      if (!current.candidateId && contactId) current.candidateId = contactId;
      if (!current.name && contact.full_name) current.name = contact.full_name.trim();
      if (!current.phone && contact.mobile_number) current.phone = contact.mobile_number.trim();
      if (!current.dateOfBirth && contact.date_of_birth) {
        current.dateOfBirth = contact.date_of_birth.trim();
      }
      for (const id of matchIds) current.matchIds.add(id);
      registerAliases(existingKey, current);
      continue;
    }

    const key = emailLower || `id:${contactId}`;
    if (!key || key === "id:") continue;
    const entry: CandidateMergeEntry = {
      candidateId: contactId,
      name: String(contact.full_name || emailRaw || "Candidate").trim(),
      email: emailRaw,
      emailLower,
      phone: String(contact.mobile_number || "").trim(),
      dateOfBirth: String(contact.date_of_birth || "").trim(),
      matchIds,
    };
    byKey.set(key, entry);
    registerAliases(key, entry);
  }

  for (const user of users) {
    if (getEffectivePortalRole(user) !== "student") continue;
    const emailRaw = String(user.email || "").trim();
    const emailLower = normalizeEmail(emailRaw);
    const candidateId = String(user.candidateId || "").trim();
    const userId = String(user.id || "").trim();
    const appNo = String(user.applicationNumber || "").trim();
    const existingKey =
      (emailLower && emailToKey.get(emailLower)) ||
      (candidateId && idToKey.get(candidateId)) ||
      (userId && idToKey.get(userId)) ||
      (appNo && idToKey.get(appNo));

    const matchIds = new Set<string>([userId, candidateId, appNo].filter(Boolean));
    if (existingKey && byKey.has(existingKey)) {
      const current = byKey.get(existingKey)!;
      if (!current.candidateId) current.candidateId = candidateId || userId;
      if (!current.name && user.name) current.name = user.name.trim();
      if (!current.email && emailRaw) {
        current.email = emailRaw;
        current.emailLower = emailLower;
      }
      if (!current.phone && user.phone) current.phone = user.phone.trim();
      for (const id of matchIds) current.matchIds.add(id);
      registerAliases(existingKey, current);
      continue;
    }

    const key = emailLower || `id:${candidateId || userId}`;
    const entry: CandidateMergeEntry = {
      candidateId: candidateId || appNo || userId,
      name: String(user.name || emailRaw || "Candidate").trim(),
      email: emailRaw,
      emailLower,
      phone: String(user.phone || "").trim(),
      dateOfBirth: "",
      matchIds,
    };
    byKey.set(key, entry);
    registerAliases(key, entry);
  }

  const activeVideos = videos
    .filter((v) => !v.isSample && !v.supersededBy)
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

  const activeSubmissions = [...submissions].sort(
    (a, b) =>
      new Date(b.uploadTimestamp || b.updatedAt || 0).getTime() -
      new Date(a.uploadTimestamp || a.updatedAt || 0).getTime(),
  );

  const candidates = [...byKey.values()].sort(
    (a, b) =>
      a.name.localeCompare(b.name, "en", { sensitivity: "base" }) ||
      a.email.localeCompare(b.email, "en", { sensitivity: "base" }),
  );

  const rows: (string | number)[][] = [
    [...CANDIDATE_CSV_HEADERS],
    ...candidates.map((candidate) => {
      const candVideos = activeVideos.filter(
        (v) =>
          (v.ownerId && candidate.matchIds.has(v.ownerId)) ||
          (v.candidateId && candidate.matchIds.has(v.candidateId)) ||
          (candidate.emailLower && normalizeEmail(v.author?.email) === candidate.emailLower),
      );
      const candSubs = activeSubmissions.filter(
        (s) =>
          (s.studentId && candidate.matchIds.has(s.studentId)) ||
          (s.candidateId && candidate.matchIds.has(s.candidateId)) ||
          (candidate.emailLower && normalizeEmail(s.studentEmail) === candidate.emailLower),
      );

      let lastTimestampMs = 0;
      let lastSubmissionDate = "";
      let totalSubmitted = 0;

      const slotLinks = SCREENING_ASSIGNMENTS.map((assignment) => {
        const sub = candSubs.find((s) => s.assignmentId === assignment.id);
        const vid =
          (sub ? candVideos.find((v) => v.id === sub.videoId) : undefined) ??
          candVideos.find((v) => v.assignmentId === assignment.id);
        const videoId = vid?.id || sub?.videoId || "";
        if (!videoId) return "";

        totalSubmitted += 1;
        const ts = sub?.uploadTimestamp || vid?.createdAt || "";
        const tsMs = ts ? new Date(ts).getTime() : 0;
        if (tsMs > lastTimestampMs) {
          lastTimestampMs = tsMs;
          lastSubmissionDate = ts;
        }
        return sanitizeAdminVideoLink(videoId, resolvedOrigin, appOrigin);
      });

      const submissionStatus =
        totalSubmitted >= SCREENING_ASSIGNMENTS.length
          ? "Completed"
          : totalSubmitted > 0
            ? "In Progress"
            : "Pending";

      return [
        candidate.candidateId,
        candidate.name,
        candidate.email,
        candidate.phone,
        candidate.dateOfBirth,
        slotLinks[0] || "",
        slotLinks[1] || "",
        slotLinks[2] || "",
        slotLinks[3] || "",
        slotLinks[4] || "",
        totalSubmitted,
        submissionStatus,
        lastSubmissionDate,
      ];
    }),
  ];

  return toCsv(rows);
}
