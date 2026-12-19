import crypto from "node:crypto";
import { isSamePhoneNumber } from "../lib/validation";
import type { EnterpriseRole, PortalRole, UserCategory } from "./types";
import {
  getDefaultDataFilePath,
  getFileMtimeMs,
  readJsonFileSync,
  writeJsonFileSync,
} from "./json-persistence";

export type RegisteredUserRecord = {
  id: string;
  candidateId?: string | undefined;
  name: string;
  email: string;
  phone: string;
  wordpressPageId?: string | undefined;
  wordpressPageUrl?: string | undefined;
  cmsSyncStatus?: "pending" | "synced" | "failed" | "not_configured" | undefined;
  year?: string | undefined;
  semester?: string | undefined;
  applicationNumber?: string | undefined;
  organization: string;
  organizationId?: string | undefined;
  designation: string;
  role: EnterpriseRole;
  userCategory: UserCategory;
  accountStatus: "active" | "suspended";
  authMode?: "profile" | "password" | undefined;
  invitedBy?: string | undefined;
  title?: string | undefined;
  timezone?: string | undefined;
  bio?: string | undefined;
  passwordHash: string;
  passwordChangedAt?: string | undefined;
  /** SHA-256 of the one-time reset token; the token itself is only ever emailed. */
  passwordResetHash?: string | undefined;
  passwordResetExpiresAt?: string | undefined;
  createdAt: string;
  updatedAt: string;
};

type PrivateUserField =
  "passwordHash" | "passwordChangedAt" | "passwordResetHash" | "passwordResetExpiresAt";

export type SafeUserProfile = Omit<RegisteredUserRecord, PrivateUserField>;

function getUsersDbPath(): string {
  return process.env["USERS_DATABASE_FILE"] || getDefaultDataFilePath("users-db.json");
}

let memoryUsers: RegisteredUserRecord[] = [];
let usersLoaded = false;
let loadedPath: string | null = null;
let loadedMtimeMs: number | null = null;

export function getEffectivePortalRole(user: {
  role?: string | undefined;
  userCategory?: UserCategory | undefined;
  organizationId?: string | undefined;
}): PortalRole {
  if (
    user.role === "super_admin" ||
    user.userCategory === "super_admin" ||
    (user.role === "admin" && !user.organizationId && user.userCategory !== "organization")
  ) {
    return "super_admin";
  }
  if (user.role === "reviewer" || user.role === "moderator" || user.userCategory === "reviewer") {
    return "reviewer";
  }
  return "student";
}

function normalizeUserRecord(raw: Partial<RegisteredUserRecord>): RegisteredUserRecord {
  const role: EnterpriseRole = raw.role || "student";
  const inferredCategory: UserCategory =
    raw.userCategory ||
    (role === "super_admin" || role === "admin"
      ? "super_admin"
      : role === "reviewer" || role === "moderator"
        ? "reviewer"
        : raw.organizationId || role === "org_admin"
          ? "organization"
          : "student");

  return {
    id: raw.id || `usr-${Date.now()}`,
    ...(raw.candidateId ? { candidateId: raw.candidateId } : {}),
    name: raw.name || "User",
    email: (raw.email || "").toLowerCase(),
    phone: raw.phone || "",
    ...(raw.wordpressPageId ? { wordpressPageId: raw.wordpressPageId } : {}),
    ...(raw.wordpressPageUrl ? { wordpressPageUrl: raw.wordpressPageUrl } : {}),
    ...(raw.cmsSyncStatus ? { cmsSyncStatus: raw.cmsSyncStatus } : {}),
    ...(raw.year ? { year: raw.year } : {}),
    ...(raw.semester ? { semester: raw.semester } : {}),
    ...(raw.applicationNumber ? { applicationNumber: raw.applicationNumber } : {}),
    organization: raw.organization || "Personal Workspace",
    ...(raw.organizationId ? { organizationId: raw.organizationId } : {}),
    designation: raw.designation || raw.title || "Member",
    role,
    userCategory: inferredCategory,
    accountStatus: raw.accountStatus || "active",
    ...(raw.authMode ? { authMode: raw.authMode } : {}),
    ...(raw.invitedBy ? { invitedBy: raw.invitedBy } : {}),
    title: raw.title || raw.designation || "Member",
    ...(raw.timezone ? { timezone: raw.timezone } : {}),
    ...(raw.bio ? { bio: raw.bio } : {}),
    passwordHash: raw.passwordHash || "",
    ...(raw.passwordChangedAt ? { passwordChangedAt: raw.passwordChangedAt } : {}),
    ...(raw.passwordResetHash ? { passwordResetHash: raw.passwordResetHash } : {}),
    ...(raw.passwordResetExpiresAt ? { passwordResetExpiresAt: raw.passwordResetExpiresAt } : {}),
    createdAt: raw.createdAt || new Date().toISOString(),
    updatedAt: raw.updatedAt || new Date().toISOString(),
  };
}

function loadUsersDb(): void {
  const dbPath = getUsersDbPath();
  const currentMtime = getFileMtimeMs(dbPath);
  if (usersLoaded && loadedPath === dbPath && loadedMtimeMs === currentMtime) return;
  const parsed = readJsonFileSync(dbPath, "users database");
  memoryUsers = Array.isArray(parsed)
    ? (parsed as Partial<RegisteredUserRecord>[]).map(normalizeUserRecord)
    : [];
  usersLoaded = true;
  loadedPath = dbPath;
  loadedMtimeMs = currentMtime;
  seedEnvConfiguredAdminUsers();
}

function upsertSeededEnvAccount(cfg: {
  id: string;
  email: string;
  password: string;
  name: string;
  phone?: string;
  year?: string;
  semester?: string;
  applicationNumber?: string;
  organization: string;
  designation: string;
  role: "super_admin" | "reviewer" | "student";
}): boolean {
  const now = new Date().toISOString();
  const normalizedEmail = cfg.email.trim().toLowerCase();
  const existingIdx = memoryUsers.findIndex((u) => u.email.toLowerCase() === normalizedEmail);
  if (existingIdx !== -1) {
    const existing = memoryUsers[existingIdx]!;
    if (!verifyPassword(cfg.password, existing.passwordHash) || existing.role !== cfg.role) {
      memoryUsers[existingIdx] = {
        ...existing,
        name: cfg.name,
        role: cfg.role,
        userCategory: cfg.role,
        accountStatus: "active",
        passwordHash: hashPassword(cfg.password),
        passwordChangedAt: now,
        ...(cfg.phone ? { phone: cfg.phone } : {}),
        ...(cfg.year ? { year: cfg.year } : {}),
        ...(cfg.semester ? { semester: cfg.semester } : {}),
        ...(cfg.applicationNumber ? { applicationNumber: cfg.applicationNumber } : {}),
        updatedAt: now,
      };
      return true;
    }
    return false;
  }

  memoryUsers.push({
    id: cfg.id,
    name: cfg.name,
    email: normalizedEmail,
    phone: cfg.phone || "",
    ...(cfg.year ? { year: cfg.year } : {}),
    ...(cfg.semester ? { semester: cfg.semester } : {}),
    ...(cfg.applicationNumber ? { applicationNumber: cfg.applicationNumber } : {}),
    organization: cfg.organization,
    designation: cfg.designation,
    title: cfg.designation,
    role: cfg.role,
    userCategory: cfg.role,
    accountStatus: "active",
    passwordHash: hashPassword(cfg.password),
    createdAt: now,
    updatedAt: now,
  });
  return true;
}

/** The administrator defined by SUPER_ADMIN_* variables; the environment always wins for it. */
export function isEnvironmentManagedUser(user: Pick<RegisteredUserRecord, "email">): boolean {
  const configured = process.env["SUPER_ADMIN_EMAIL"]?.trim().toLowerCase();
  return Boolean(configured) && user.email.toLowerCase() === configured;
}

function seedEnvConfiguredAdminUsers(): void {
  let dirty = false;

  // Keep only a single configured Administrator (Super Admin)
  const superEmail = process.env["SUPER_ADMIN_EMAIL"]?.trim();
  const superPass = process.env["SUPER_ADMIN_PASSWORD"]?.trim();
  const superName = process.env["SUPER_ADMIN_NAME"]?.trim() || "Super Administrator";
  if (superEmail && superPass) {
    dirty =
      upsertSeededEnvAccount({
        id: "usr-super-admin",
        email: superEmail,
        password: superPass,
        name: superName,
        organization: "TRUSTGRID Administration",
        designation: "Super Administrator",
        role: "super_admin",
      }) || dirty;
  }

  const demoStudentEmail = process.env["DEMO_STUDENT_EMAIL"]?.trim();
  const demoStudentPass = process.env["DEMO_STUDENT_PASSWORD"]?.trim();
  const demoStudentName = process.env["DEMO_STUDENT_NAME"]?.trim() || "Aarav Sharma";
  const demoStudentPhone = process.env["DEMO_STUDENT_PHONE"]?.trim() || "+91 98765 43210";
  const demoStudentApp = process.env["DEMO_STUDENT_APP_NUMBER"]?.trim() || "APP-2026-001";
  if (demoStudentEmail && demoStudentPass) {
    dirty =
      upsertSeededEnvAccount({
        id: "usr-demo-student",
        email: demoStudentEmail,
        password: demoStudentPass,
        name: demoStudentName,
        phone: demoStudentPhone,
        year: "3rd Year",
        semester: "Semester 6",
        applicationNumber: demoStudentApp,
        organization: "TRUSTGRID Candidate",
        designation: "Student",
        role: "student",
      }) || dirty;
  }

  if (dirty) saveUsersDb();
}

function saveUsersDb(): void {
  const dbPath = getUsersDbPath();
  loadedPath = dbPath;
  loadedMtimeMs = writeJsonFileSync(dbPath, memoryUsers, "users database");
}

export function toSafeUser(record: RegisteredUserRecord): SafeUserProfile {
  const {
    passwordHash: _hash,
    passwordChangedAt: _changedAt,
    passwordResetHash: _resetHash,
    passwordResetExpiresAt: _resetExpiry,
    ...safe
  } = record;
  return safe;
}

/** Securely hash password with per-user random salt using scrypt */
export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${derived}`;
}

const ABSENT_USER_HASH = `${"0".repeat(32)}:${"0".repeat(128)}`;

/**
 * Checks a password for an account that may not exist. Always does the same amount of work, so
 * response times do not reveal which email addresses are registered.
 */
export function verifyUserPassword(password: string, user: RegisteredUserRecord | null): boolean {
  const matches = verifyPassword(password, user?.passwordHash || ABSENT_USER_HASH);
  return Boolean(user?.passwordHash) && matches;
}

/** Constant-time password verification */
export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(":");
  if (parts.length !== 2) return false;
  const salt = parts[0];
  const expectedHex = parts[1];
  if (!salt || !expectedHex) return false;

  try {
    const derived = crypto.scryptSync(password, salt, 64);
    const expected = Buffer.from(expectedHex, "hex");
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export function findUserByEmail(email: string): RegisteredUserRecord | null {
  loadUsersDb();
  const normalized = email.trim().toLowerCase();
  return memoryUsers.find((u) => u.email.toLowerCase() === normalized) || null;
}

/** Student who uses this phone number, ignoring formatting and an optional country code. */
export function findStudentByPhone(
  phone: string,
  excludeUserId?: string,
): RegisteredUserRecord | null {
  loadUsersDb();
  return (
    memoryUsers.find(
      (u) =>
        u.id !== excludeUserId &&
        getEffectivePortalRole(u) === "student" &&
        isSamePhoneNumber(u.phone, phone),
    ) ?? null
  );
}

/** Application numbers name the student's CMS page, so two students must never share one. */
export function findStudentByApplicationNumber(
  applicationNumber: string,
  excludeUserId?: string,
): RegisteredUserRecord | null {
  loadUsersDb();
  const target = applicationNumber.trim().toUpperCase();
  if (!target) return null;
  return (
    memoryUsers.find(
      (u) => u.id !== excludeUserId && (u.applicationNumber ?? "").toUpperCase() === target,
    ) ?? null
  );
}

export function generateApplicationNumber(): string {
  return `STU-${crypto.randomBytes(6).toString("hex").toUpperCase()}`;
}

export function findUserById(id: string): RegisteredUserRecord | null {
  loadUsersDb();
  return memoryUsers.find((u) => u.id === id) || null;
}

export function listRegisteredUsers(filters?: {
  organizationId?: string | undefined;
  userCategory?: UserCategory | undefined;
  role?: EnterpriseRole | undefined;
}): SafeUserProfile[] {
  loadUsersDb();
  let rows = [...memoryUsers];
  if (filters?.organizationId) {
    rows = rows.filter((u) => u.organizationId === filters.organizationId);
  }
  if (filters?.userCategory) {
    rows = rows.filter((u) => u.userCategory === filters.userCategory);
  }
  if (filters?.role) {
    rows = rows.filter((u) => u.role === filters.role);
  }
  return rows.map(toSafeUser);
}

export function createRegisteredUser(input: {
  name: string;
  email: string;
  phone: string;
  year?: string | undefined;
  semester?: string | undefined;
  applicationNumber?: string | undefined;
  organization: string;
  organizationId?: string | undefined;
  designation: string;
  password: string;
  role?: EnterpriseRole | undefined;
  userCategory?: UserCategory | undefined;
  authMode?: "profile" | "password" | undefined;
  invitedBy?: string | undefined;
}): SafeUserProfile {
  loadUsersDb();
  const normalizedEmail = input.email.trim().toLowerCase();
  if (memoryUsers.some((u) => u.email.toLowerCase() === normalizedEmail)) {
    throw new Error("An account with this email address already exists.");
  }

  const now = new Date().toISOString();
  const role: EnterpriseRole = input.role ?? "student";
  const userCategory: UserCategory =
    input.userCategory ??
    (role === "super_admin" || role === "admin"
      ? "super_admin"
      : role === "reviewer" || role === "moderator"
        ? "reviewer"
        : input.organizationId || role === "org_admin"
          ? "organization"
          : "direct_user");

  const record: RegisteredUserRecord = {
    id: `usr-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`,
    name: input.name.trim(),
    email: normalizedEmail,
    phone: input.phone.trim(),
    ...(input.year?.trim() ? { year: input.year.trim() } : {}),
    ...(input.semester?.trim() ? { semester: input.semester.trim() } : {}),
    ...(input.applicationNumber?.trim()
      ? { applicationNumber: input.applicationNumber.trim().toUpperCase() }
      : {}),
    organization: input.organization.trim(),
    ...(input.organizationId ? { organizationId: input.organizationId } : {}),
    designation: input.designation.trim(),
    title: input.designation.trim(),
    role,
    userCategory,
    accountStatus: "active",
    ...(input.authMode ? { authMode: input.authMode } : {}),
    ...(input.invitedBy ? { invitedBy: input.invitedBy } : {}),
    passwordHash: hashPassword(input.password),
    createdAt: now,
    updatedAt: now,
  };

  memoryUsers.unshift(record);
  saveUsersDb();
  return toSafeUser(record);
}

export function upsertCentralStudentUserRecord(input: {
  id: string;
  candidateId?: string | undefined;
  name: string;
  email: string;
  phone?: string | undefined;
  accountStatus?: "pending" | "active" | "suspended" | "revoked" | undefined;
  createdAt?: string | undefined;
}): SafeUserProfile | null {
  loadUsersDb();
  const normalizedEmail = input.email.trim().toLowerCase();
  if (!normalizedEmail) return null;
  const targetStatus: "active" | "suspended" =
    input.accountStatus === "suspended" || input.accountStatus === "revoked"
      ? "suspended"
      : "active";

  const existingIdx = memoryUsers.findIndex(
    (u) =>
      u.id === input.id ||
      (input.candidateId && u.candidateId === input.candidateId) ||
      u.email.toLowerCase() === normalizedEmail,
  );
  const existing = existingIdx !== -1 ? memoryUsers[existingIdx] : undefined;
  if (existing) {
    if (getEffectivePortalRole(existing) !== "student") return null;
    const nextName = input.name.trim() || existing.name;
    const nextPhone = input.phone?.trim() || existing.phone;
    const nextCandidateId = input.candidateId || existing.candidateId;
    const dirty =
      existing.name !== nextName ||
      existing.email.toLowerCase() !== normalizedEmail ||
      existing.phone !== nextPhone ||
      existing.candidateId !== nextCandidateId ||
      existing.accountStatus !== targetStatus;
    if (!dirty) return toSafeUser(existing);

    const updated: RegisteredUserRecord = {
      ...existing,
      ...(nextCandidateId ? { candidateId: nextCandidateId } : {}),
      name: nextName,
      email: normalizedEmail,
      phone: nextPhone,
      accountStatus: targetStatus,
      updatedAt: new Date().toISOString(),
    };
    memoryUsers[existingIdx] = updated;
    saveUsersDb();
    return toSafeUser(updated);
  }

  const now = new Date().toISOString();
  const record: RegisteredUserRecord = {
    id: input.id,
    ...(input.candidateId ? { candidateId: input.candidateId } : {}),
    name: input.name.trim() || normalizedEmail.split("@")[0] || "Candidate",
    email: normalizedEmail,
    phone: input.phone?.trim() || "",
    organization: "Candidate Portal",
    designation: "Candidate",
    title: "Candidate",
    role: "student",
    userCategory: "student",
    accountStatus: targetStatus,
    authMode: "password",
    passwordHash: "",
    createdAt: input.createdAt || now,
    updatedAt: now,
  };
  memoryUsers.unshift(record);
  saveUsersDb();
  return toSafeUser(record);
}

export function updateRegisteredUser(
  id: string,
  updates: {
    name?: string | undefined;
    phone?: string | undefined;
    wordpressPageId?: string | undefined;
    wordpressPageUrl?: string | undefined;
    cmsSyncStatus?: "pending" | "synced" | "failed" | "not_configured" | undefined;
    year?: string | undefined;
    semester?: string | undefined;
    applicationNumber?: string | undefined;
    organization?: string | undefined;
    organizationId?: string | undefined;
    designation?: string | undefined;
    title?: string | undefined;
    timezone?: string | undefined;
    bio?: string | undefined;
    role?: EnterpriseRole | undefined;
    accountStatus?: "active" | "suspended" | undefined;
    userCategory?: UserCategory | undefined;
    password?: string | undefined;
  },
): SafeUserProfile | null {
  loadUsersDb();
  const idx = memoryUsers.findIndex((u) => u.id === id);
  if (idx === -1) return null;
  const existing = memoryUsers[idx];
  if (!existing) return null;

  const updated: RegisteredUserRecord = {
    ...existing,
    ...(updates.name !== undefined ? { name: updates.name.trim() } : {}),
    ...(updates.phone !== undefined ? { phone: updates.phone.trim() } : {}),
    ...(updates.wordpressPageId !== undefined ? { wordpressPageId: updates.wordpressPageId } : {}),
    ...(updates.wordpressPageUrl !== undefined
      ? { wordpressPageUrl: updates.wordpressPageUrl }
      : {}),
    ...(updates.cmsSyncStatus !== undefined ? { cmsSyncStatus: updates.cmsSyncStatus } : {}),
    ...(updates.year !== undefined ? { year: updates.year.trim() } : {}),
    ...(updates.semester !== undefined ? { semester: updates.semester.trim() } : {}),
    ...(updates.applicationNumber !== undefined
      ? { applicationNumber: updates.applicationNumber.trim().toUpperCase() }
      : {}),
    ...(updates.organization !== undefined ? { organization: updates.organization.trim() } : {}),
    ...(updates.organizationId !== undefined ? { organizationId: updates.organizationId } : {}),
    ...(updates.designation !== undefined
      ? { designation: updates.designation.trim(), title: updates.designation.trim() }
      : {}),
    ...(updates.title !== undefined ? { title: updates.title.trim() } : {}),
    ...(updates.timezone !== undefined ? { timezone: updates.timezone.trim() } : {}),
    ...(updates.bio !== undefined ? { bio: updates.bio.trim() } : {}),
    ...(updates.role !== undefined ? { role: updates.role } : {}),
    ...(updates.accountStatus !== undefined ? { accountStatus: updates.accountStatus } : {}),
    ...(updates.userCategory !== undefined ? { userCategory: updates.userCategory } : {}),
    ...(updates.password !== undefined
      ? {
          passwordHash: hashPassword(updates.password),
          passwordChangedAt: new Date().toISOString(),
          authMode: "password" as const,
          passwordResetHash: undefined,
          passwordResetExpiresAt: undefined,
        }
      : {}),
    updatedAt: new Date().toISOString(),
  };

  memoryUsers[idx] = updated;
  saveUsersDb();
  return toSafeUser(updated);
}

const PASSWORD_RESET_TTL_MS = 60 * 60 * 1000;

function hashResetToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

/** Issues a one-hour, single-use password reset token, replacing any earlier one. */
export function createPasswordResetToken(userId: string): string | null {
  loadUsersDb();
  const user = memoryUsers.find((u) => u.id === userId);
  if (!user) return null;
  const token = crypto.randomBytes(32).toString("base64url");
  user.passwordResetHash = hashResetToken(token);
  user.passwordResetExpiresAt = new Date(Date.now() + PASSWORD_RESET_TTL_MS).toISOString();
  saveUsersDb();
  return token;
}

export function findUserByResetToken(token: string): RegisteredUserRecord | null {
  if (!token) return null;
  loadUsersDb();
  const hash = hashResetToken(token);
  const user = memoryUsers.find((u) => u.passwordResetHash === hash);
  if (!user?.passwordResetExpiresAt) return null;
  return new Date(user.passwordResetExpiresAt).getTime() > Date.now() ? user : null;
}

/** Number of administrators who can still sign in, optionally ignoring one account. */
export function countActiveSuperAdmins(excludeUserId?: string): number {
  loadUsersDb();
  return memoryUsers.filter(
    (u) =>
      u.id !== excludeUserId &&
      u.accountStatus === "active" &&
      getEffectivePortalRole(u) === "super_admin",
  ).length;
}

/** Remove a single registered user record by ID. Returns the deleted safe profile or null. */
export function deleteRegisteredUser(id: string): SafeUserProfile | null {
  loadUsersDb();
  const idx = memoryUsers.findIndex((u) => u.id === id);
  if (idx === -1) return null;
  const [removed] = memoryUsers.splice(idx, 1);
  if (!removed) return null;
  saveUsersDb();
  return toSafeUser(removed);
}

/**
 * Remove registered/existing users (by default preserving Super Admin accounts so admin portal stays accessible).
 */
export function clearRegisteredUsers(options?: {
  preserveSuperAdmins?: boolean | undefined;
}): SafeUserProfile[] {
  loadUsersDb();
  const preserveSuperAdmins = options?.preserveSuperAdmins !== false;
  const removed: SafeUserProfile[] = [];
  const kept: RegisteredUserRecord[] = [];

  for (const user of memoryUsers) {
    if (preserveSuperAdmins && getEffectivePortalRole(user) === "super_admin") {
      kept.push(user);
    } else {
      removed.push(toSafeUser(user));
    }
  }

  if (removed.length > 0) {
    memoryUsers = kept;
    saveUsersDb();
  }
  return removed;
}
