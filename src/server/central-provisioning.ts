import crypto from "node:crypto";
import {
  CentralAuthError,
  centralSupabaseAdminRequest,
  linkCentralCandidateRecord,
  normalizeCentralEmail,
  provisionCentralCandidateAccount,
} from "./central-auth";
import { querySheetsViaAppsScript, syncUserToGoogleSheets } from "./sheets";
import { upsertCentralStudentUserRecord } from "./users";
import { validateEmail, validateFullName, validatePhone } from "../lib/validation";

type CandidateRecord = {
  id: string;
  full_name: string | null;
  email: string | null;
  mobile_number: string | null;
  date_of_birth: string | null;
  legacy_portal_user_id?: string | null;
  created_at?: string | null;
  auth_user_id: string | null;
  account_status: "pending" | "active" | "suspended" | "revoked";
  provisioning_status:
    "not_started" | "dry_run" | "invitation_sent" | "active" | "failed" | "needs_review";
  provisioning_attempts: number;
};

type SupabaseAuthUser = {
  id: string;
  email?: string | null;
  email_confirmed_at?: string | null;
};

export type CandidateProvisioningResult = {
  candidateId: string;
  email: string;
  status:
    | "ready"
    | "invalid"
    | "already_linked"
    | "existing_auth_account"
    | "previously_invited"
    | "invited"
    | "reconciled"
    | "needs_review"
    | "failed";
  errorCode?: string;
};

export type CentralCandidateDashboardRow = {
  candidateId: string;
  name: string;
  email: string;
  accountStatus: CandidateRecord["account_status"];
  provisioningStatus: CandidateRecord["provisioning_status"];
  videoAccess: "not_approved" | "pending" | "approved" | "active" | "suspended" | "revoked";
  authLinked: boolean;
};

const CANDIDATE_FIELDS =
  "id,full_name,email,mobile_number,date_of_birth,legacy_portal_user_id,created_at,auth_user_id,account_status,provisioning_status,provisioning_attempts";

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function isCandidateRecord(value: unknown): value is CandidateRecord {
  if (!value || typeof value !== "object") return false;
  const record = value as Partial<CandidateRecord>;
  return (
    typeof record.id === "string" &&
    (typeof record.full_name === "string" || record.full_name === null) &&
    (typeof record.email === "string" || record.email === null) &&
    (typeof record.mobile_number === "string" || record.mobile_number === null) &&
    (typeof record.date_of_birth === "string" || record.date_of_birth === null) &&
    (typeof record.auth_user_id === "string" || record.auth_user_id === null) &&
    typeof record.account_status === "string" &&
    typeof record.provisioning_status === "string" &&
    typeof record.provisioning_attempts === "number"
  );
}

function isValidDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function validateCandidate(record: CandidateRecord): string | null {
  if (!record.full_name || !validateFullName(record.full_name).valid) return "invalid_name";
  if (!record.email || !validateEmail(record.email).valid) return "invalid_email";
  if (!record.mobile_number || !validatePhone(record.mobile_number).valid) {
    return "invalid_mobile";
  }
  if (!record.date_of_birth || !isValidDate(record.date_of_birth)) {
    return "invalid_date_of_birth";
  }
  return null;
}

async function readJson<T>(response: Response): Promise<T | null> {
  try {
    return (await response.json()) as T;
  } catch {
    return null;
  }
}

async function getCandidates(candidateIds: string[]): Promise<CandidateRecord[]> {
  const query = new URLSearchParams({
    select: CANDIDATE_FIELDS,
    id: `in.(${candidateIds.join(",")})`,
  });
  const response = await centralSupabaseAdminRequest(
    `/rest/v1/student_contacts?${query.toString()}`,
  );
  if (!response.ok) throw new CentralAuthError("Candidate records could not be loaded.", 503);
  const result: unknown = await readJson<unknown>(response);
  if (!Array.isArray(result) || !result.every(isCandidateRecord)) {
    throw new CentralAuthError("Candidate records could not be read safely.", 503);
  }
  return result;
}

export async function getCentralCandidateDashboard(input: {
  page: number;
  pageSize: number;
  search: string;
}): Promise<{
  candidates: CentralCandidateDashboardRow[];
  total: number;
  stats: Record<string, unknown>;
}> {
  const page = Math.max(1, Math.floor(input.page));
  const pageSize = Math.max(1, Math.min(100, Math.floor(input.pageSize)));
  const offset = (page - 1) * pageSize;
  const query = new URLSearchParams({
    select: CANDIDATE_FIELDS,
    order: "full_name.asc",
    limit: String(pageSize),
    offset: String(offset),
  });
  const safeSearch = input.search
    .replace(/[(),.*'"\\]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 100);
  if (safeSearch) {
    query.set("or", `(full_name.ilike.*${safeSearch}*,email.ilike.*${safeSearch}*)`);
  }
  const candidatesResponse = await centralSupabaseAdminRequest(
    `/rest/v1/student_contacts?${query.toString()}`,
    {
      headers: { Prefer: "count=exact" },
    },
  );
  if (!candidatesResponse.ok) {
    throw new CentralAuthError("Candidate dashboard could not be loaded.", 503);
  }
  const records: unknown = await readJson<unknown>(candidatesResponse);
  if (!Array.isArray(records) || !records.every(isCandidateRecord)) {
    throw new CentralAuthError("Candidate dashboard data could not be read safely.", 503);
  }
  const contentRange = candidatesResponse.headers.get("content-range");
  const total = Number(contentRange?.split("/")[1]);
  const candidateIds = records.map((candidate) => candidate.id);
  let permissions: Array<{ candidate_id: string; application_id: string; status: string }> = [];
  if (candidateIds.length > 0) {
    const permissionQuery = new URLSearchParams({
      select: "candidate_id,application_id,status",
      candidate_id: `in.(${candidateIds.join(",")})`,
    });
    const permissionResponse = await centralSupabaseAdminRequest(
      `/rest/v1/candidate_app_access?${permissionQuery.toString()}`,
    );
    if (!permissionResponse.ok) {
      throw new CentralAuthError("Candidate application permissions could not be loaded.", 503);
    }
    const permissionRows: unknown = await readJson<unknown>(permissionResponse);
    if (!Array.isArray(permissionRows)) {
      throw new CentralAuthError(
        "Candidate application permissions could not be read safely.",
        503,
      );
    }
    permissions = permissionRows.filter(
      (row): row is { candidate_id: string; application_id: string; status: string } =>
        Boolean(
          row &&
          typeof row === "object" &&
          typeof (row as { candidate_id?: unknown }).candidate_id === "string" &&
          typeof (row as { application_id?: unknown }).application_id === "string" &&
          typeof (row as { status?: unknown }).status === "string",
        ),
    );
  }
  const videoAccessByCandidate = new Map(
    permissions
      .filter((permission) => permission.application_id === "video_portal")
      .map((permission) => [permission.candidate_id, permission.status]),
  );
  const statsResponse = await centralSupabaseAdminRequest(
    "/rest/v1/rpc/central_auth_dashboard_stats",
    { method: "POST", body: "{}" },
  );
  if (!statsResponse.ok)
    throw new CentralAuthError("Candidate dashboard statistics are unavailable.", 503);
  const statsBody: unknown = await readJson<unknown>(statsResponse);
  if (!statsBody || typeof statsBody !== "object") {
    throw new CentralAuthError("Candidate dashboard statistics are unavailable.", 503);
  }
  const accessStates = ["pending", "approved", "active", "suspended", "revoked"] as const;
  return {
    candidates: records.map((candidate) => {
      const state = videoAccessByCandidate.get(candidate.id);
      return {
        candidateId: candidate.id,
        name: candidate.full_name || "",
        email: normalizeCentralEmail(candidate.email || ""),
        accountStatus: candidate.account_status,
        provisioningStatus: candidate.provisioning_status,
        videoAccess: accessStates.find((item) => item === state) ?? "not_approved",
        authLinked: Boolean(candidate.auth_user_id),
      };
    }),
    total: Number.isFinite(total) ? total : records.length,
    stats: statsBody as Record<string, unknown>,
  };
}

async function findAuthUsersByEmail(email: string): Promise<SupabaseAuthUser[]> {
  const query = new URLSearchParams({
    filter: normalizeCentralEmail(email),
    page: "1",
    per_page: "1000",
  });
  const response = await centralSupabaseAdminRequest(`/auth/v1/admin/users?${query.toString()}`);
  if (!response.ok)
    throw new CentralAuthError("Authentication accounts could not be checked.", 503);
  const body: unknown = await readJson<unknown>(response);
  const users = body && typeof body === "object" ? (body as { users?: unknown }).users : undefined;
  if (!Array.isArray(users)) {
    throw new CentralAuthError("Authentication accounts could not be checked.", 503);
  }
  return users.filter(
    (user): user is SupabaseAuthUser =>
      Boolean(user) &&
      typeof user === "object" &&
      typeof (user as SupabaseAuthUser).id === "string",
  );
}

async function getAuthUserById(authUserId: string): Promise<SupabaseAuthUser | null> {
  const response = await centralSupabaseAdminRequest(
    `/auth/v1/admin/users/${encodeURIComponent(authUserId)}`,
  );
  if (response.status === 404) return null;
  if (!response.ok) throw new CentralAuthError("Authentication account could not be checked.", 503);
  const user: unknown = await readJson<unknown>(response);
  if (!user || typeof user !== "object" || typeof (user as SupabaseAuthUser).id !== "string") {
    throw new CentralAuthError("Authentication account could not be checked.", 503);
  }
  return user as SupabaseAuthUser;
}

async function findKnownInviteForReconciliation(
  candidateId: string,
  email: string,
): Promise<SupabaseAuthUser | null> {
  const query = new URLSearchParams({
    select: "auth_user_id",
    candidate_id: `eq.${candidateId}`,
    operation: "eq.invite",
    outcome: "eq.failed",
    error_code: "eq.invite_link_failed",
    order: "created_at.desc",
    limit: "1",
  });
  const response = await centralSupabaseAdminRequest(
    `/rest/v1/candidate_provisioning_logs?${query.toString()}`,
  );
  if (!response.ok) throw new CentralAuthError("Provisioning history could not be checked.", 503);
  const rows: unknown = await readJson<unknown>(response);
  if (!Array.isArray(rows) || !rows[0] || typeof rows[0] !== "object") return null;
  const authUserId = (rows[0] as { auth_user_id?: unknown }).auth_user_id;
  if (typeof authUserId !== "string") return null;
  const user = await getAuthUserById(authUserId);
  return user && normalizeCentralEmail(user.email || "") === normalizeCentralEmail(email)
    ? user
    : null;
}

async function writeProvisioningLog(input: {
  candidateId: string;
  authUserId?: string;
  operation: "dry_run" | "invite" | "retry" | "reconcile";
  outcome: "ready" | "invited" | "linked" | "failed" | "needs_review";
  errorCode?: string;
  actorAuthUserId: string;
  idempotencyKey: string;
}): Promise<void> {
  const response = await centralSupabaseAdminRequest(
    "/rest/v1/candidate_provisioning_logs?on_conflict=idempotency_key",
    {
      method: "POST",
      headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
      body: JSON.stringify({
        candidate_id: input.candidateId,
        ...(input.authUserId ? { auth_user_id: input.authUserId } : {}),
        operation: input.operation,
        outcome: input.outcome,
        ...(input.errorCode ? { error_code: input.errorCode } : {}),
        initiated_by: input.actorAuthUserId,
        idempotency_key: input.idempotencyKey,
      }),
    },
  );
  if (!response.ok) throw new CentralAuthError("Provisioning activity could not be recorded.", 503);
}

async function updateCandidate(
  candidateId: string,
  changes: Record<string, unknown>,
): Promise<void> {
  const query = new URLSearchParams({ id: `eq.${candidateId}` });
  const response = await centralSupabaseAdminRequest(
    `/rest/v1/student_contacts?${query.toString()}`,
    {
      method: "PATCH",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify(changes),
    },
  );
  if (!response.ok)
    throw new CentralAuthError("Candidate account state could not be updated.", 503);
}

async function ensurePendingVideoPermission(candidateId: string): Promise<void> {
  const response = await centralSupabaseAdminRequest(
    "/rest/v1/candidate_app_access?on_conflict=candidate_id%2Capplication_id",
    {
      method: "POST",
      headers: { Prefer: "resolution=ignore-duplicates,return=minimal" },
      body: JSON.stringify({
        candidate_id: candidateId,
        application_id: "video_portal",
        status: "pending",
      }),
    },
  );
  if (!response.ok) throw new CentralAuthError("Loom permission could not be recorded.", 503);
}

async function getVideoPermissionStatus(candidateId: string): Promise<string | null> {
  const query = new URLSearchParams({
    select: "status",
    candidate_id: `eq.${candidateId}`,
    application_id: "eq.video_portal",
    limit: "1",
  });
  const response = await centralSupabaseAdminRequest(
    `/rest/v1/candidate_app_access?${query.toString()}`,
  );
  if (!response.ok) throw new CentralAuthError("Loom access approval could not be checked.", 503);
  const rows: unknown = await readJson<unknown>(response);
  if (!Array.isArray(rows)) {
    throw new CentralAuthError("Loom access approval could not be checked.", 503);
  }
  const first = rows[0];
  return first &&
    typeof first === "object" &&
    typeof (first as { status?: unknown }).status === "string"
    ? (first as { status: string }).status
    : null;
}

function result(
  candidate: CandidateRecord,
  status: CandidateProvisioningResult["status"],
  errorCode?: string,
): CandidateProvisioningResult {
  return {
    candidateId: candidate.id,
    email: normalizeCentralEmail(candidate.email || ""),
    status,
    ...(errorCode ? { errorCode } : {}),
  };
}

async function flagForManualReview(
  candidate: CandidateRecord,
  errorCode: string,
  actorAuthUserId: string,
  runId: string,
  authUserId?: string,
): Promise<void> {
  await updateCandidate(candidate.id, {
    provisioning_status: "needs_review",
    last_provisioning_error_code: errorCode,
  });
  await writeProvisioningLog({
    candidateId: candidate.id,
    ...(authUserId ? { authUserId } : {}),
    operation: "invite",
    outcome: "needs_review",
    errorCode,
    actorAuthUserId,
    idempotencyKey: `${runId}:${candidate.id}:review`,
  });
}

async function provisionCandidate(
  candidate: CandidateRecord,
  options: { dryRun: boolean; actorAuthUserId: string; runId: string },
): Promise<CandidateProvisioningResult> {
  const validationError = validateCandidate(candidate);
  if (validationError) {
    if (!options.dryRun) {
      await flagForManualReview(candidate, validationError, options.actorAuthUserId, options.runId);
    }
    return result(candidate, "invalid", validationError);
  }
  if (candidate.auth_user_id) {
    const linkedUser = await getAuthUserById(candidate.auth_user_id);
    if (
      linkedUser &&
      normalizeCentralEmail(linkedUser.email || "") === normalizeCentralEmail(candidate.email || "")
    ) {
      if (!options.dryRun) await ensurePendingVideoPermission(candidate.id);
      return result(candidate, "already_linked");
    }
    if (!options.dryRun) {
      await flagForManualReview(
        candidate,
        "linked_auth_identity_mismatch",
        options.actorAuthUserId,
        options.runId,
        candidate.auth_user_id,
      );
    }
    return result(candidate, "needs_review", "linked_auth_identity_mismatch");
  }
  if (candidate.provisioning_status === "invitation_sent") {
    return result(candidate, "needs_review", "invitation_link_missing");
  }
  if ((await getVideoPermissionStatus(candidate.id)) !== "approved") {
    return result(candidate, "invalid", "loom_access_not_approved");
  }

  const candidateEmail = candidate.email || "";
  const failedInvite = await findKnownInviteForReconciliation(candidate.id, candidateEmail);
  if (failedInvite) {
    if (options.dryRun) return result(candidate, "ready");
    try {
      await updateCandidate(candidate.id, {
        auth_user_id: failedInvite.id,
        account_status: "pending",
        provisioning_status: "invitation_sent",
        provisioning_attempts: candidate.provisioning_attempts + 1,
        last_provisioning_error_code: null,
      });
      await ensurePendingVideoPermission(candidate.id);
      await writeProvisioningLog({
        candidateId: candidate.id,
        authUserId: failedInvite.id,
        operation: "reconcile",
        outcome: "linked",
        actorAuthUserId: options.actorAuthUserId,
        idempotencyKey: `${options.runId}:${candidate.id}:reconcile`,
      });
      return result(candidate, "reconciled");
    } catch {
      return result(candidate, "failed", "reconciliation_failed");
    }
  }

  const existingUsers = await findAuthUsersByEmail(candidateEmail);
  const emailMatches = existingUsers.filter(
    (user) => normalizeCentralEmail(user.email || "") === normalizeCentralEmail(candidateEmail),
  );
  if (emailMatches.length > 0) {
    if (!options.dryRun) {
      await flagForManualReview(
        candidate,
        "existing_auth_account_unlinked",
        options.actorAuthUserId,
        options.runId,
      );
    }
    return result(candidate, "existing_auth_account", "manual_review_required");
  }
  if (options.dryRun) return result(candidate, "ready");

  const baseUrl = process.env["APPLICATION_BASE_URL"]?.trim();
  if (!baseUrl) return result(candidate, "failed", "activation_url_not_configured");
  let redirectTo: URL;
  try {
    redirectTo = new URL("/reset-password", baseUrl);
  } catch {
    return result(candidate, "failed", "activation_url_not_configured");
  }
  if (redirectTo.protocol !== "https:" && redirectTo.hostname !== "localhost") {
    return result(candidate, "failed", "activation_url_not_configured");
  }

  const invitation = await centralSupabaseAdminRequest(
    `/auth/v1/invite?redirect_to=${encodeURIComponent(redirectTo.toString())}`,
    {
      method: "POST",
      body: JSON.stringify({
        email: normalizeCentralEmail(candidateEmail),
        data: { full_name: candidate.full_name || "", candidate_id: candidate.id },
      }),
    },
  );
  const invitedUser = await readJson<unknown>(invitation);
  if (
    !invitation.ok ||
    !invitedUser ||
    typeof invitedUser !== "object" ||
    typeof (invitedUser as SupabaseAuthUser).id !== "string"
  ) {
    if (!options.dryRun) {
      await flagForManualReview(
        candidate,
        invitation.status === 409 || invitation.status === 422
          ? "auth_account_conflict"
          : "invitation_failed",
        options.actorAuthUserId,
        options.runId,
      );
    }
    await writeProvisioningLog({
      candidateId: candidate.id,
      operation: "invite",
      outcome: "needs_review",
      errorCode:
        invitation.status === 409 || invitation.status === 422
          ? "auth_account_conflict"
          : "invitation_failed",
      actorAuthUserId: options.actorAuthUserId,
      idempotencyKey: `${options.runId}:${candidate.id}:invite`,
    });
    return result(candidate, "needs_review", "invitation_failed");
  }

  const user = invitedUser as SupabaseAuthUser;
  const ttl = Number.parseInt(process.env["CENTRAL_AUTH_INVITATION_TTL_SECONDS"] || "3600", 10);
  const expiresAt = new Date(Date.now() + Math.max(300, Math.min(ttl, 604_800)) * 1000);
  try {
    await updateCandidate(candidate.id, {
      auth_user_id: user.id,
      account_status: "pending",
      provisioning_status: "invitation_sent",
      provisioning_attempts: candidate.provisioning_attempts + 1,
      last_provisioning_error_code: null,
      invitation_sent_at: new Date().toISOString(),
      invitation_expires_at: expiresAt.toISOString(),
    });
    await ensurePendingVideoPermission(candidate.id);
  } catch {
    await writeProvisioningLog({
      candidateId: candidate.id,
      authUserId: user.id,
      operation: "invite",
      outcome: "failed",
      errorCode: "invite_link_failed",
      actorAuthUserId: options.actorAuthUserId,
      idempotencyKey: `${options.runId}:${candidate.id}:invite_link`,
    });
    return result(candidate, "failed", "invite_link_failed");
  }

  await writeProvisioningLog({
    candidateId: candidate.id,
    authUserId: user.id,
    operation: "invite",
    outcome: "invited",
    actorAuthUserId: options.actorAuthUserId,
    idempotencyKey: `${options.runId}:${candidate.id}:invite`,
  });
  return result(candidate, "invited");
}

export async function provisionCandidates(input: {
  candidateIds: string[];
  dryRun: boolean;
  batchSize?: number;
  actorAuthUserId: string;
}): Promise<{
  results: CandidateProvisioningResult[];
  counts: {
    requested: number;
    ready: number;
    invited: number;
    failed: number;
    needsReview: number;
  };
}> {
  if (
    !input.dryRun &&
    process.env["CENTRAL_AUTH_PROVISIONING_ENABLED"]?.trim().toLowerCase() !== "true"
  ) {
    throw new CentralAuthError(
      "Secure invitations are disabled until account provisioning is explicitly approved.",
      403,
    );
  }
  const maxBatchSize = Math.max(
    1,
    Math.min(Number.parseInt(process.env["CENTRAL_AUTH_MAX_BATCH_SIZE"] || "10", 10) || 10, 10),
  );
  const requestedBatchSize = input.batchSize ?? maxBatchSize;
  if (
    input.candidateIds.length === 0 ||
    input.candidateIds.length > maxBatchSize ||
    requestedBatchSize < 1 ||
    requestedBatchSize > maxBatchSize ||
    input.candidateIds.some((id) => !isUuid(id)) ||
    new Set(input.candidateIds).size !== input.candidateIds.length
  ) {
    throw new CentralAuthError(
      `Select between 1 and ${maxBatchSize} unique candidate IDs per request.`,
      400,
    );
  }

  const candidates = await getCandidates(input.candidateIds);
  const candidateById = new Map(candidates.map((candidate) => [candidate.id, candidate]));
  const runId = crypto.randomUUID();
  const results: CandidateProvisioningResult[] = [];
  for (let i = 0; i < input.candidateIds.length; i += requestedBatchSize) {
    const batch = input.candidateIds.slice(i, i + requestedBatchSize);
    for (const candidateId of batch) {
      const candidate = candidateById.get(candidateId);
      if (!candidate) {
        results.push({
          candidateId,
          email: "",
          status: "invalid",
          errorCode: "candidate_not_found",
        });
        continue;
      }
      const candidateResult = await provisionCandidate(candidate, {
        dryRun: input.dryRun,
        actorAuthUserId: input.actorAuthUserId,
        runId,
      });
      results.push(candidateResult);
      if (input.dryRun) {
        const outcome =
          candidateResult.status === "ready"
            ? "ready"
            : candidateResult.status === "failed"
              ? "failed"
              : candidateResult.status === "already_linked" ||
                  candidateResult.status === "reconciled"
                ? "linked"
                : "needs_review";
        await writeProvisioningLog({
          candidateId,
          operation: "dry_run",
          outcome,
          ...(candidateResult.errorCode ? { errorCode: candidateResult.errorCode } : {}),
          actorAuthUserId: input.actorAuthUserId,
          idempotencyKey: `${runId}:${candidateId}:dry_run`,
        });
      }
    }
  }

  return {
    results,
    counts: {
      requested: input.candidateIds.length,
      ready: results.filter((item) => item.status === "ready").length,
      invited: results.filter((item) => item.status === "invited").length,
      failed: results.filter((item) => item.status === "failed").length,
      needsReview: results.filter(
        (item) =>
          item.status === "needs_review" ||
          item.status === "existing_auth_account" ||
          item.status === "invalid",
      ).length,
    },
  };
}

export async function updateCandidateVideoAccess(
  candidateId: string,
  status: "approved" | "active" | "suspended" | "revoked",
  actorAuthUserId: string,
): Promise<void> {
  if (!isUuid(candidateId)) throw new CentralAuthError("Candidate ID is not valid.", 400);
  const candidates = await getCandidates([candidateId]);
  const candidate = candidates[0];
  if (!candidate) throw new CentralAuthError("Candidate not found.", 404);
  if (!candidate.auth_user_id && status !== "approved") {
    throw new CentralAuthError("Provision the candidate account before changing access.", 409);
  }

  if (status === "active") {
    if (!candidate.auth_user_id) {
      throw new CentralAuthError("Provision the candidate account before activating access.", 409);
    }
    const linkedUser = await getAuthUserById(candidate.auth_user_id);
    if (
      !linkedUser ||
      normalizeCentralEmail(linkedUser.email || "") !== normalizeCentralEmail(candidate.email || "")
    ) {
      throw new CentralAuthError("The linked authentication account needs manual review.", 409);
    }
    if (!linkedUser.email_confirmed_at) {
      throw new CentralAuthError("Candidate email verification is still pending.", 409);
    }
    if ((await getVideoPermissionStatus(candidateId)) !== "approved") {
      throw new CentralAuthError("Approve Loom access before activating the account.", 409);
    }
  }

  const accessResponse = await centralSupabaseAdminRequest(
    "/rest/v1/candidate_app_access?on_conflict=candidate_id%2Capplication_id",
    {
      method: "POST",
      headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
      body: JSON.stringify({
        candidate_id: candidateId,
        application_id: "video_portal",
        status,
        ...(status === "approved"
          ? {
              approved_by: actorAuthUserId,
              approved_at: new Date().toISOString(),
            }
          : {}),
      }),
    },
  );
  if (!accessResponse.ok) {
    throw new CentralAuthError("Loom access permission could not be updated.", 503);
  }
  if (status === "active") {
    await updateCandidate(candidateId, {
      account_status: "active",
      provisioning_status: "active",
      last_provisioning_error_code: null,
    });
  }
}

export type CandidateSyncSummary = {
  sheetRowsAnalyzed: number;
  supabaseCandidates: number;
  accountsCreated: number;
  emailsConfirmed: number;
  localUsersHydrated: number;
  sheetsSynced: number;
  needsReview: number;
};

/**
 * Analyzes candidate rows across Google Sheets and Supabase `student_contacts`, creates missing
 * password-based Auth accounts (`First4 + Last4Phone + DD`) without email OTP blockers, hydrates
 * Loom's local/durable `users` store, and mirrors safe candidate metadata back to Loom Sheets.
 */
export async function syncSupabaseAndSheetCandidates(): Promise<CandidateSyncSummary> {
  const summary: CandidateSyncSummary = {
    sheetRowsAnalyzed: 0,
    supabaseCandidates: 0,
    accountsCreated: 0,
    emailsConfirmed: 0,
    localUsersHydrated: 0,
    sheetsSynced: 0,
    needsReview: 0,
  };

  // 1. Pull rows from Google Sheet `Users` tab and merge into Supabase `student_contacts`.
  const superEmail = (process.env["SUPER_ADMIN_EMAIL"] || "").trim().toLowerCase();
  const sheetRes = await querySheetsViaAppsScript("Users").catch(() => ({
    ok: false,
    records: [] as Record<string, string>[],
  }));
  if (sheetRes.ok && sheetRes.records.length > 0) {
    for (const row of sheetRes.records) {
      const email = normalizeCentralEmail(row["email"] || "");
      const role = String(row["role"] || "student").trim().toLowerCase();
      if (!email || email === superEmail || role === "super_admin" || role === "reviewer") continue;
      if (!validateEmail(email).valid) continue;
      summary.sheetRowsAnalyzed++;
      const sheetFullName = (row["full_name"] || row["name"] || "").trim();
      const sheetMobile = (row["phone"] || row["mobile_number"] || "").trim();
      const sheetDob = (row["date_of_birth"] || "").trim();
      await linkCentralCandidateRecord({
        email,
        ...(sheetFullName ? { fullName: sheetFullName } : {}),
        ...(sheetMobile ? { mobileNumber: sheetMobile } : {}),
        ...(sheetDob ? { dateOfBirth: sheetDob } : {}),
      }).catch(() => null);
    }
  }

  // 2. Load all candidates from Supabase `student_contacts`.
  const query = new URLSearchParams({
    select: CANDIDATE_FIELDS,
    order: "created_at.asc",
    limit: "1000",
  });
  const listRes = await centralSupabaseAdminRequest(`/rest/v1/student_contacts?${query.toString()}`);
  if (!listRes.ok) {
    throw new CentralAuthError("Candidate list could not be loaded from Supabase.", 503);
  }
  const rawList: unknown = await readJson<unknown>(listRes);
  if (!Array.isArray(rawList)) return summary;
  const contacts = rawList.filter(isCandidateRecord);
  summary.supabaseCandidates = contacts.length;

  for (const contact of contacts) {
    const email = normalizeCentralEmail(contact.email || "");
    if (!email || !contact.full_name) {
      summary.needsReview++;
      continue;
    }

    let isLinked = Boolean(contact.auth_user_id);
    if (!contact.auth_user_id && ["pending", "active"].includes(contact.account_status)) {
      const res = await provisionCentralCandidateAccount(centralSupabaseAdminRequest, contact, {
        dryRun: false,
        confirmEmail: true,
      }).catch(() => ({ status: "failed" as const }));
      if (res.status === "created" || res.status === "relinked") {
        summary.accountsCreated++;
        isLinked = true;
      } else if (res.status === "invalid" || res.status === "needs_review" || res.status === "failed") {
        summary.needsReview++;
      }
    } else if (contact.auth_user_id) {
      const authUser = await getAuthUserById(contact.auth_user_id).catch(() => null);
      if (authUser && !authUser.email_confirmed_at) {
        const confirmRes = await centralSupabaseAdminRequest(
          `/auth/v1/admin/users/${encodeURIComponent(contact.auth_user_id)}`,
          { method: "PUT", body: JSON.stringify({ email_confirm: true }) },
        ).catch(() => null);
        if (confirmRes?.ok) summary.emailsConfirmed++;
      }
    }

    const portalUserId = contact.legacy_portal_user_id || contact.id;
    const localUser = upsertCentralStudentUserRecord({
      id: portalUserId,
      candidateId: contact.id,
      name: contact.full_name,
      email,
      phone: contact.mobile_number || "",
      accountStatus: contact.account_status,
      ...(contact.created_at ? { createdAt: contact.created_at } : {}),
    });
    if (localUser) {
      summary.localUsersHydrated++;
      const sheetSync = await syncUserToGoogleSheets("update_profile", {
        ...localUser,
        candidateId: contact.id,
        dateOfBirth: contact.date_of_birth || undefined,
        registrationDate: contact.created_at || localUser.createdAt,
        applicationStatus: isLinked ? "Active" : "Registered",
      }).catch(() => ({ synced: false }));
      if (sheetSync.synced) summary.sheetsSynced++;
    }
  }

  return summary;
}
