/** Loom's use of the shared central sign-in. The logic itself lives in ./central/core.js. */
import {
  buildCandidateCredential,
  CentralAuthError,
  createCentralAuth,
  CREDENTIAL_PROBLEMS,
  normalizeCentralEmail,
  provisionCandidate,
  type CentralSession,
  type CentralSignIn,
  type CentralStep,
} from "./central/core.js";
import {
  toCentralCandidateProfile,
  type CentralAdminIdentity,
  type CentralCandidateIdentity,
} from "./central-session-context";

export { CentralAuthError, normalizeCentralEmail };

export const centralAuth = createCentralAuth({
  applicationId: "video_portal",
  cookiePrefix: "loom",
  allowReviewers: true,
  requireAdminMfa: false,
  requireCandidateOtp: false,
  syncCandidateOnVerify: false,
  sessionCacheMs: 15_000,
  accessDeniedMessage: "Your Loom Video Portal access is not active.",
});

export type CentralSessionResolution = CentralSession;

export function isCentralAuthEnabled(): boolean {
  const configured = process.env["CENTRAL_AUTH_ENABLED"]?.trim().toLowerCase();
  if (configured === "true") return true;
  if (configured === "false") return false;
  if (process.env["NODE_ENV"] === "test") return false;
  if (process.env["NODE_ENV"] === "production") return true;
  return Boolean(
    process.env["SUPABASE_URL"]?.trim() &&
    (process.env["SUPABASE_SERVICE_ROLE_KEY"] || process.env["SUPABASE_SECRET_KEY"])?.trim(),
  );
}

/** The form field that each incomplete detail belongs to. */
const FIELD_OF_PROBLEM: Record<string, string> = {
  invalid_email: "email",
  invalid_name: "name",
  invalid_mobile: "phone",
  invalid_date_of_birth: "dateOfBirth",
};

export function fieldErrorsOf(code: string): Record<string, string> {
  const field = FIELD_OF_PROBLEM[code];
  return field ? { [field]: CREDENTIAL_PROBLEMS[code] ?? "" } : {};
}

/** The password every student account starts with, or the detail that is missing for it. */
export function buildStudentPassword(student: {
  name: string;
  email: string;
  phone: string;
  dateOfBirth: string;
}): { password: string; fieldErrors: Record<string, string> } {
  const credential = buildCandidateCredential({
    full_name: student.name,
    email: student.email,
    mobile_number: student.phone,
    date_of_birth: student.dateOfBirth,
  });
  return credential.error === undefined
    ? { password: credential.password, fieldErrors: {} }
    : { password: "", fieldErrors: fieldErrorsOf(credential.error) };
}

/** Creates one account for all four applications and sends an email verification code. */
export async function registerCentralCandidate(
  request: Request,
  student: { name: string; email: string; phone: string; dateOfBirth: string },
) {
  const created = await centralAuth.registerCandidate(request, {
    fullName: student.name,
    email: student.email,
    mobileNumber: student.phone,
    dateOfBirth: student.dateOfBirth,
  });
  return {
    profile: toCentralCandidateProfile({ ...created, portalUserId: created.candidateId }),
    step: created.step,
    message: created.message,
    cookieHeaders: created.cookieHeaders,
  };
}

export const verifyCentralSignupCode = centralAuth.verifySignupCode;
export const resendCentralSignupCode = centralAuth.resendSignupCode;

export const centralSupabaseAdminRequest = centralAuth.adminRequest;
export const provisionCentralCandidateAccount = provisionCandidate;
export const linkCentralCandidateRecord = centralAuth.linkCandidate;
export const clearCentralAuthCookieHeaders = centralAuth.clearSessionCookies;
export const clearCentralAdminMfaCookieHeaders = centralAuth.clearPendingCookies;
export const logoutCentralCandidate = centralAuth.signOut;
export const requestCentralPasswordRecovery = centralAuth.requestPasswordRecovery;
export const resetCentralPassword = centralAuth.resetPassword;
export const changeCentralPassword = centralAuth.changePassword;
export const beginCentralAdminMfaEnrollment = centralAuth.beginMfaEnrollment;
export const completeCentralAdminMfaEnrollment = centralAuth.completeMfaEnrollment;

export function writeCentralAuditLog(entry: {
  actor_auth_user_id?: string;
  action: string;
  result: "success" | "failure" | "denied";
  entity_type: string;
  entity_id?: string;
  error_code?: string;
}): Promise<void> {
  return centralAuth.writeAuditLog(entry);
}

/** The emailed code is the second step, asked for on a device the candidate has not used before. */
export async function signInCentralCandidate(
  email: string,
  password: string,
  emailCode: string,
  request: Request,
): Promise<CentralStep | CentralSignIn<CentralCandidateIdentity>> {
  return emailCode
    ? centralAuth.verifyCandidateCode(request, emailCode)
    : centralAuth.signInCandidate(email, password, request);
}

export function signInCentralAdmin(
  email: string,
  password: string,
  mfaCode: string,
  request: Request,
): Promise<CentralStep | CentralSignIn<CentralAdminIdentity>> {
  return centralAuth.signInAdmin(email, password, mfaCode, request);
}

export async function resolveCentralCandidateSession(
  request: Request,
): Promise<CentralSessionResolution | null> {
  return isCentralAuthEnabled() ? centralAuth.resolveSession(request) : null;
}
