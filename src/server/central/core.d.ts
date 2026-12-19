/* eslint-disable @typescript-eslint/no-explicit-any -- each application has its own payloads */
export type CentralCandidate = {
  authUserId: string;
  candidateId: string;
  portalUserId: string;
  fullName: string;
  email: string;
  mobileNumber: string;
  dateOfBirth: string | null;
  appRecordId: string | null;
};

export type CentralAdmin = {
  authUserId: string;
  email: string;
  fullName: string;
  role: "super_admin" | "reviewer";
};

export type CentralStep = {
  step: "email_code" | "totp";
  message: string;
  identity?: undefined;
  cookieHeaders: string[];
};

export type CentralSignIn<T> = { step?: undefined; identity: T; cookieHeaders: string[] };

export type CentralSession = {
  identity: CentralCandidate | null;
  adminIdentity: CentralAdmin | null;
  cookieHeaders: string[];
};

export type SheetPayload = Record<string, any>;

export type SyncRow = {
  id: string;
  revision: string;
  record_type: string;
  record_key: string;
  candidate_id: string | null;
};

export type SyncOutcome = {
  state: "synced" | "pending" | "rejected";
  result?: Record<string, any>;
  error?: string;
};

export type SyncEntry = {
  recordType: string;
  recordKey?: string;
  candidateId?: string | null;
  actorAuthUserId?: string | null;
  payload: SheetPayload;
  payloadPath?: string | null;
};

export type SendToSheet = (payload: SheetPayload, row: SyncRow) => Promise<unknown>;

export type CandidateDetails = {
  email: string;
  fullName?: string;
  mobileNumber?: string;
  dateOfBirth?: string;
};

export type CentralHelpers = {
  adminRequest(path: string, init?: RequestInit): Promise<Response>;
  findSyncRecord(
    recordType: string,
    recordKey: string,
    columns?: string,
  ): Promise<Record<string, any> | null>;
  linkCandidate(details: CandidateDetails): Promise<string | null>;
  /** Finds or adds the person and opens their account if they have none. Never throws. */
  openAccount(details: CandidateDetails): Promise<{ candidateId: string | null; status: string }>;
  readFromAppsScript(params: SheetPayload): Promise<Response>;
  saveAppRecordId(candidateId: string, appRecordId: string): Promise<boolean>;
  syncRecord(entry: SyncEntry, send?: SendToSheet): Promise<SyncOutcome>;
};

export type ActionContext = {
  candidate: CentralCandidate | null;
  admin: CentralAdmin | null;
  helpers: CentralHelpers;
};

export type ActionRule = {
  access: "public" | "candidate" | "admin";
  /** Reads go straight to the Apps Script. Writes are saved in Supabase first. */
  read?: boolean;
  /** Same key = same record: a repeated write updates it instead of adding another. */
  key?: (payload: SheetPayload) => string | undefined;
  /** The record this one is part of, which must belong to the same candidate. */
  belongsTo?: (payload: SheetPayload) => { recordType: string; recordKey: string };
  prepare?: (
    payload: SheetPayload,
    context: ActionContext,
  ) =>
    | Promise<{ payload?: SheetPayload; candidateId?: string | null } | void>
    | { payload?: SheetPayload; candidateId?: string | null }
    | void;
  /** Answers a read from Supabase. Without a result the Apps Script is asked. */
  answer?: (
    payload: SheetPayload,
    context: ActionContext,
  ) => Promise<SheetPayload | null> | SheetPayload | null;
  filter?: (result: any, context: ActionContext) => unknown;
  /** False when the app needs the script's own reply; otherwise extra fields for a queued reply. */
  queued?: false | ((payload: SheetPayload) => SheetPayload);
};

export type CentralAuthOptions = {
  applicationId: "online_application" | "video_portal" | "online_testing" | "hackathon_submission";
  cookiePrefix: string;
  allowReviewers?: boolean;
  allowLargePayloads?: boolean;
  /** Require Super Admin TOTP authenticator (default true). */
  requireAdminMfa?: boolean;
  /** Require candidate email OTP on first login / unrecognized devices (default true). */
  requireCandidateOtp?: boolean;
  /** Lets a new person create their own account through the "register" action. */
  allowSignUp?: boolean;
  /** Syncs candidate registration to Apps Script on email verification (default true when APPS_SCRIPT_URL is set). */
  syncCandidateOnVerify?: boolean;
  sessionCacheMs?: number;
  accessDeniedMessage?: string;
  mfaSetupMessage?: string;
  actions?: Record<string, ActionRule>;
  onCandidateSignIn?: (
    candidate: CentralCandidate,
    helpers: CentralHelpers,
  ) => Promise<SheetPayload> | SheetPayload;
};

export type CentralAuth = {
  cookieNames: { access: string; refresh: string; pending: string; device: string };
  adminRequest(path: string, init?: RequestInit): Promise<Response>;
  beginMfaEnrollment(
    email: string,
    password: string,
    request: Request,
  ): Promise<{ factorId: string; qrCode: string; cookieHeaders: string[] }>;
  changePassword(request: Request, currentPassword: string, newPassword: string): Promise<string[]>;
  clearPendingCookies(request: Request): string[];
  clearSessionCookies(request: Request): string[];
  completeMfaEnrollment(
    request: Request,
    factorId: string,
    code: string,
  ): Promise<CentralSignIn<CentralAdmin>>;
  handleRequest(request: Request): Promise<Response>;
  linkCandidate: CentralHelpers["linkCandidate"];
  registerCandidate(
    request: Request,
    details: CandidateDetails,
  ): Promise<{
    candidateId: string;
    email: string;
    fullName: string;
    mobileNumber: string;
    step: "signup_email_code";
    message: string;
    cookieHeaders: string[];
  }>;
  resendSignupCode(request: Request): Promise<{
    step: "signup_email_code";
    email: string;
    message: string;
    cookieHeaders: string[];
  }>;
  requestPasswordRecovery(email: string, request?: Request): Promise<void>;
  resetPassword(accessToken: string, password: string): Promise<void>;
  resolveSession(request: Request): Promise<CentralSession | null>;
  retryPending(
    send?: SendToSheet,
    limit?: number,
  ): Promise<{ synced: number; pending: number; rejected: number }>;
  signInAdmin(
    email: string,
    password: string,
    code: string,
    request: Request,
  ): Promise<CentralStep | CentralSignIn<CentralAdmin>>;
  signInCandidate(
    email: string,
    password: string,
    request: Request,
  ): Promise<CentralStep | CentralSignIn<CentralCandidate>>;
  signOut(request: Request): Promise<string[]>;
  syncRecord: CentralHelpers["syncRecord"];
  verifyCandidateCode(request: Request, code: string): Promise<CentralSignIn<CentralCandidate>>;
  verifySignupCode(
    request: Request,
    code: string,
  ): Promise<{
    verified: true;
    candidateId: string;
    email: string;
    fullName: string;
    mobileNumber: string;
    dateOfBirth: string | null;
    generatedPassword: string;
    message: string;
    cookieHeaders: string[];
  }>;
  writeAuditLog(entry: Record<string, unknown>): Promise<void>;
};

export declare class CentralAuthError extends Error {
  status: number;
  code: string;
  constructor(message: string, status: number, code?: string);
}
export declare class CentralAuthUnavailableError extends CentralAuthError {
  constructor();
}
export declare const APPLICATION_IDS: string[];
export declare const CREDENTIAL_PROBLEMS: Record<string, string>;
export declare function normalizeCentralEmail(email: unknown): string;
export declare function parseBirthDate(value: unknown): string | null;
export declare function stripSecrets<T>(value: T): T;
export declare function buildCandidateCredential(
  candidate: Record<string, unknown>,
): { email: string; password: string; error?: undefined } | { error: string };
export declare function createCentralAuth(options: CentralAuthOptions): CentralAuth;
export declare function provisionCandidate(
  adminRequest: (path: string, init?: RequestInit) => Promise<Response>,
  candidate: Record<string, any>,
  options?: { dryRun?: boolean; confirmEmail?: boolean },
): Promise<{ status: string; errorCode?: string }>;
