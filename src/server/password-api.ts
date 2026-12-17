import { validateEmail, validatePassword } from "../lib/validation";
import { writeAuditLog } from "./audit-logs";
import {
  CentralAuthError,
  changeCentralPassword,
  isCentralAuthEnabled,
  requestCentralPasswordRecovery,
  resetCentralPassword,
} from "./central-auth";
import { getCentralCandidateIdentity } from "./central-session-context";
import {
  createAdminSessionCookieHeader,
  createSessionCookieHeader,
  getAdminSessionProfile,
  getSessionUserProfile,
} from "./auth";
import { runInBackground } from "./background";
import { commitChanges } from "./durable-store";
import {
  err,
  getTrustedOrigin,
  json,
  readJsonObject,
  RequestError,
  text,
  tooManyRequests,
} from "./http";
import { dispatchEmailMessage, formatEmailHtml } from "./notifications";
import { checkSharedRateLimit, extractClientIp } from "./security";
import {
  createPasswordResetToken,
  findUserByEmail,
  findUserById,
  findUserByResetToken,
  isEnvironmentManagedUser,
  updateRegisteredUser,
  verifyUserPassword,
  type RegisteredUserRecord,
} from "./users";

const FORGOT_RESPONSE =
  "If an account uses this email address, a link to set a new password is on its way. The link works for one hour.";

function readNewPassword(body: Record<string, unknown>): string {
  const password = text(body["password"]);
  const check = validatePassword(password);
  if (!check.valid) throw new RequestError(check.error ?? "Choose a different password.");
  if (password !== text(body["confirmPassword"])) {
    throw new RequestError("Password and confirm password do not match.");
  }
  return password;
}

function audit(
  request: Request,
  user: Pick<RegisteredUserRecord, "id" | "name" | "email" | "role">,
  action: string,
  details: string,
  result: "success" | "failure" = "success",
): void {
  writeAuditLog({
    userId: user.id,
    userName: user.name,
    userEmail: user.email,
    userRole: user.role,
    ipAddress: extractClientIp(request),
    action,
    result,
    entityType: "Users",
    entityId: user.id,
    details,
  });
}

/** Creates a one-hour link for setting a new password. Null when no safe address is known. */
export function createPasswordResetLink(request: Request, userId: string): string | null {
  const origin = getTrustedOrigin(request);
  if (!origin) {
    console.error("[password] Set APPLICATION_BASE_URL so password reset links can be created.");
    return null;
  }
  const token = createPasswordResetToken(userId);
  // The fragment is never sent to a server, so the token stays out of logs and Referer headers.
  return token ? `${origin}/reset-password#token=${token}` : null;
}

async function emailResetLink(user: RegisteredUserRecord, link: string): Promise<void> {
  const lines = [
    `Hello ${user.name},`,
    "Use the button below to set a new TRUSTGRID password. The link works once and expires in one hour.",
    "If you did not ask for this, you can ignore this email. Your password has not changed.",
  ];
  const result = await dispatchEmailMessage({
    to: [user.email],
    subject: "Set a new TRUSTGRID password",
    textBody: [...lines, link].join("\n\n"),
    htmlBody: formatEmailHtml("Set a new password", lines, "Set new password", link),
    // The Apps Script relay records the text version in a spreadsheet, so leave the link out of it.
    relayTextBody: [...lines, "Please view this email as HTML to see the button."].join("\n\n"),
  });
  if (result.status !== "sent") {
    console.error(`[password] Reset email was not delivered: ${result.error ?? result.status}`);
  }
}

async function handleForgot(request: Request): Promise<Response> {
  const byAddress = await checkSharedRateLimit(request, "password_forgot", 20, 15 * 60_000);
  if (!byAddress.allowed) {
    return tooManyRequests("Too many requests. Please try again later.", byAddress.retryAfterSec);
  }
  const email = validateEmail(text((await readJsonObject(request))["email"]));
  if (!email.valid) return err(email.error ?? "Enter a valid email address.", 400);

  // Every path below gives the same answer, so this form cannot reveal who has an account.
  const perAccount = await checkSharedRateLimit(
    request,
    "password_forgot_account",
    3,
    60 * 60_000,
    email.normalized,
  );
  if (isCentralAuthEnabled()) {
    if (perAccount.allowed) {
      try {
        await requestCentralPasswordRecovery(email.normalized, request);
      } catch (error) {
        if (error instanceof CentralAuthError) {
          if (error.status === 429) return tooManyRequests(error.message, 60);
          return err(error.message, error.status);
        }
        throw error;
      }
    }
    return json({ success: true, message: FORGOT_RESPONSE });
  }

  const user = findUserByEmail(email.normalized);
  if (perAccount.allowed && user?.accountStatus === "active" && !isEnvironmentManagedUser(user)) {
    const link = createPasswordResetLink(request, user.id);
    if (link) {
      audit(request, user, "auth.password_reset_requested", "Password reset link requested.");
      runInBackground("password reset email", () => emailResetLink(user, link));
    }
  }
  return json({ success: true, message: FORGOT_RESPONSE });
}

async function handleReset(request: Request): Promise<Response> {
  const limit = await checkSharedRateLimit(request, "password_reset", 20, 15 * 60_000);
  if (!limit.allowed) {
    return tooManyRequests("Too many attempts. Please try again later.", limit.retryAfterSec);
  }
  const body = await readJsonObject(request);
  const password = readNewPassword(body);
  const accessToken = text(body["accessToken"]);
  if (isCentralAuthEnabled() && accessToken) {
    try {
      await resetCentralPassword(accessToken, password);
    } catch (error) {
      if (error instanceof CentralAuthError) return err(error.message, error.status);
      throw error;
    }
    return json({
      success: true,
      message: "Your password has been changed. You can sign in now.",
    });
  }
  const user = findUserByResetToken(text(body["token"]));
  if (!user || user.accountStatus !== "active") {
    return err("This link has expired or was already used. Please request a new one.", 400);
  }
  updateRegisteredUser(user.id, { password });
  await commitChanges();
  audit(request, user, "auth.password_reset", "Password changed with an emailed link.");
  return json({ success: true, message: "Your password has been changed. You can sign in now." });
}

async function handleChange(request: Request, portal: "student" | "admin"): Promise<Response> {
  if (portal === "student" && getCentralCandidateIdentity(request)) {
    const body = await readJsonObject(request);
    const password = readNewPassword(body);
    try {
      const cookies = await changeCentralPassword(request, text(body["currentPassword"]), password);
      const headers = new Headers();
      for (const cookie of cookies) headers.append("Set-Cookie", cookie);
      return json({ success: true, message: "Your password has been changed." }, 200, headers);
    } catch (error) {
      if (error instanceof CentralAuthError) {
        return err(error.message, error.status, {
          fieldErrors: error.status === 400 ? { currentPassword: error.message } : {},
        });
      }
      throw error;
    }
  }
  const profile =
    portal === "admin" ? getAdminSessionProfile(request) : getSessionUserProfile(request);
  const user = profile ? findUserById(profile.id) : null;
  if (!user) return err("Authentication required.", 401);
  if (isEnvironmentManagedUser(user)) {
    return err(
      "This account's password is set in the server configuration and cannot be changed here.",
      400,
    );
  }
  const limit = await checkSharedRateLimit(request, "password_change", 10, 15 * 60_000, user.id);
  if (!limit.allowed) {
    return tooManyRequests("Too many attempts. Please try again later.", limit.retryAfterSec);
  }
  const body = await readJsonObject(request);
  const password = readNewPassword(body);
  if (!verifyUserPassword(text(body["currentPassword"]), user)) {
    audit(request, user, "auth.password_changed", "Current password was incorrect.", "failure");
    return err("Your current password is not correct.", 400, {
      fieldErrors: { currentPassword: "Your current password is not correct." },
    });
  }
  updateRegisteredUser(user.id, { password });
  await commitChanges();
  audit(request, user, "auth.password_changed", "Password changed from the profile page.");
  // All older sessions stop working, so give this browser a new one.
  const createCookie =
    portal === "admin" ? createAdminSessionCookieHeader : createSessionCookieHeader;
  return json({ success: true, message: "Your password has been changed." }, 200, {
    "Set-Cookie": createCookie(user.id, user.role, request),
  });
}

export async function handlePasswordRequest(
  request: Request,
  url: URL,
  method: string,
): Promise<Response | null> {
  if (method !== "POST") return null;
  switch (url.pathname) {
    case "/api/auth/password/forgot":
      return handleForgot(request);
    case "/api/auth/password/reset":
      return handleReset(request);
    case "/api/student/auth/password":
      return handleChange(request, "student");
    case "/api/admin/auth/password":
      return handleChange(request, "admin");
    default:
      return null;
  }
}
