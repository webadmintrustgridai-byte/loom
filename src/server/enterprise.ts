import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { listVideos } from "./db";
import { listRegisteredUsers, type SafeUserProfile } from "./users";
import type { EnterpriseRole, OrganizationType, UserCategory, VideoAuthor } from "./types";
import { getFileMtimeMs, writeJsonFileSync } from "./json-persistence";

export type SubscriptionPlan = "free" | "pro" | "enterprise" | "campus";
export type SubscriptionStatus = "active" | "trial" | "past_due" | "suspended";

export type OrganizationRecord = {
  id: string;
  name: string;
  type: OrganizationType; // company | college | university | firm
  domain: string;
  industry: string;
  plan: SubscriptionPlan;
  subscriptionStatus: SubscriptionStatus;
  seatLimit: number;
  storageLimitGb: number;
  adminUserId?: string | undefined;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
};

export type EnrollmentInvitationRecord = {
  id: string;
  organizationId: string;
  organizationName: string;
  email: string;
  name: string;
  designation: string;
  memberKind: "employee" | "student" | "faculty" | "member";
  role: EnterpriseRole;
  inviteToken: string;
  status: "pending" | "accepted" | "revoked";
  invitedBy: string;
  createdAt: string;
  acceptedAt?: string | undefined;
};

export type EnterpriseActivityLog = {
  id: string;
  userId: string;
  actorName: string;
  actorEmail: string;
  userCategory: UserCategory;
  organizationId?: string | undefined;
  action: string;
  entityType: string;
  entityId: string;
  details: string;
  timestamp: string;
};

export type AccessPermissionRule = {
  key: string;
  label: string;
  description: string;
  super_admin: boolean;
  org_admin: boolean;
  creator: boolean;
  moderator: boolean;
  viewer: boolean;
  direct_user: boolean;
};

type EnterpriseDbState = {
  organizations: OrganizationRecord[];
  invitations: EnrollmentInvitationRecord[];
  activityLogs: EnterpriseActivityLog[];
  permissions: AccessPermissionRule[];
};

const DEFAULT_PERMISSIONS: AccessPermissionRule[] = [
  {
    key: "platform.manage_orgs",
    label: "Register & Manage Organizations",
    description: "Register companies, colleges, universities, firms & subscriptions",
    super_admin: true,
    org_admin: false,
    creator: false,
    moderator: false,
    viewer: false,
    direct_user: false,
  },
  {
    key: "org.enroll_members",
    label: "Enroll Employees / Students",
    description: "Create member accounts & send enrollment invitations within own org",
    super_admin: true,
    org_admin: true,
    creator: false,
    moderator: false,
    viewer: false,
    direct_user: false,
  },
  {
    key: "studio.record_and_merge",
    label: "Recording Studio & Video Merge",
    description: "Record screen/camera, apply effects, merge clips",
    super_admin: true,
    org_admin: true,
    creator: true,
    moderator: false,
    viewer: false,
    direct_user: true,
  },
  {
    key: "ai.generate_and_analytics",
    label: "AI Video Generation & AI Analytics",
    description: "Access AI video workflows and analytics dashboards",
    super_admin: true,
    org_admin: true,
    creator: true,
    moderator: true,
    viewer: false,
    direct_user: true,
  },
  {
    key: "cms.manage_org_videos",
    label: "Manage Organization Videos",
    description: "Edit or delete videos inside own organization",
    super_admin: true,
    org_admin: true,
    creator: false,
    moderator: true,
    viewer: false,
    direct_user: false,
  },
];

function getEnterpriseDbPath(): string {
  return (
    process.env["ENTERPRISE_DATABASE_FILE"] ||
    path.join(process.cwd(), "data", "enterprise-db.json")
  );
}

let cachedState: EnterpriseDbState | null = null;
let cachedPath: string | null = null;
let cachedMtimeMs: number | null = null;

function ensureDir(filePath: string): void {
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

function defaultState(): EnterpriseDbState {
  return {
    organizations: [],
    invitations: [],
    activityLogs: [],
    permissions: DEFAULT_PERMISSIONS.map((p) => ({ ...p })),
  };
}

function loadEnterpriseDb(): EnterpriseDbState {
  const dbPath = getEnterpriseDbPath();
  const currentMtime = getFileMtimeMs(dbPath);
  if (cachedState && cachedPath === dbPath && cachedMtimeMs === currentMtime) return cachedState;
  ensureDir(dbPath);
  try {
    if (fs.existsSync(dbPath)) {
      const raw = fs.readFileSync(dbPath, "utf-8");
      const parsed = JSON.parse(raw) as Partial<EnterpriseDbState>;
      cachedState = {
        organizations: Array.isArray(parsed.organizations) ? parsed.organizations : [],
        invitations: Array.isArray(parsed.invitations) ? parsed.invitations : [],
        activityLogs: Array.isArray(parsed.activityLogs) ? parsed.activityLogs : [],
        permissions:
          Array.isArray(parsed.permissions) && parsed.permissions.length > 0
            ? parsed.permissions
            : DEFAULT_PERMISSIONS.map((p) => ({ ...p })),
      };
    } else {
      cachedState = defaultState();
    }
  } catch {
    cachedState = defaultState();
  }
  cachedPath = dbPath;
  cachedMtimeMs = currentMtime;
  return cachedState;
}

function saveEnterpriseDb(): void {
  const dbPath = getEnterpriseDbPath();
  const state = loadEnterpriseDb();
  cachedPath = dbPath;
  cachedMtimeMs = writeJsonFileSync(dbPath, state, "enterprise database");
}

// ============================================================================
// Role & Tenant Isolation Helpers
// ============================================================================

type MinimalUser = {
  id: string;
  role?: string | undefined;
  userCategory?: UserCategory | undefined;
  organizationId?: string | undefined;
};

export function isSuperAdmin(user: MinimalUser | null | undefined): boolean {
  if (!user) return false;
  if (user.role === "super_admin" || user.userCategory === "super_admin") return true;
  // Backward-compatible legacy platform admin (no organizationId and not marked direct/org)
  return user.role === "admin" && !user.organizationId && user.userCategory !== "organization";
}

export function isOrgAdmin(user: MinimalUser | null | undefined): boolean {
  if (!user) return false;
  return (
    Boolean(user.organizationId) &&
    (user.role === "org_admin" || (user.userCategory === "organization" && user.role === "admin"))
  );
}

export function isDirectUser(user: MinimalUser | null | undefined): boolean {
  if (!user) return false;
  if (isSuperAdmin(user) || isOrgAdmin(user)) return false;
  return user.userCategory === "direct_user" || !user.organizationId;
}

export function canManageOrganization(
  user: MinimalUser | null | undefined,
  organizationId: string,
): boolean {
  if (!user) return false;
  if (isSuperAdmin(user)) return true;
  return isOrgAdmin(user) && user.organizationId === organizationId;
}

export function canAccessOrganization(
  user: MinimalUser | null | undefined,
  organizationId: string,
): boolean {
  if (!user) return false;
  if (isSuperAdmin(user)) return true;
  return Boolean(user.organizationId) && user.organizationId === organizationId;
}

// ============================================================================
// Organizations & Subscriptions CRUD
// ============================================================================

export type OrganizationWithUsage = OrganizationRecord & {
  memberCount: number;
  pendingInvites: number;
  videoCount: number;
  storageUsedBytes: number;
};

export function attachOrganizationUsage(org: OrganizationRecord): OrganizationWithUsage {
  const db = loadEnterpriseDb();
  const members = listRegisteredUsers({ organizationId: org.id });
  const orgVideos = listVideos({ organizationId: org.id });
  const storageUsedBytes = orgVideos.reduce((acc, v) => acc + (v.fileSize || 0), 0);
  const pendingInvites = db.invitations.filter(
    (inv) => inv.organizationId === org.id && inv.status === "pending",
  ).length;

  return {
    ...org,
    memberCount: members.length,
    pendingInvites,
    videoCount: orgVideos.length,
    storageUsedBytes,
  };
}

export function listOrganizations(typeFilter?: string): OrganizationWithUsage[] {
  const db = loadEnterpriseDb();
  let orgs = [...db.organizations];
  if (typeFilter && typeFilter !== "all") {
    orgs = orgs.filter((o) => o.type === typeFilter);
  }
  return orgs.map(attachOrganizationUsage);
}

export function getOrganizationById(orgId: string): OrganizationWithUsage | null {
  const db = loadEnterpriseDb();
  const org = db.organizations.find((o) => o.id === orgId);
  return org ? attachOrganizationUsage(org) : null;
}

export function createOrganization(input: {
  name: string;
  type: OrganizationType;
  domain?: string | undefined;
  industry?: string | undefined;
  plan?: SubscriptionPlan | undefined;
  subscriptionStatus?: SubscriptionStatus | undefined;
  seatLimit?: number | undefined;
  storageLimitGb?: number | undefined;
  createdBy: string;
}): OrganizationWithUsage {
  const db = loadEnterpriseDb();
  const trimmedName = input.name.trim();
  if (!trimmedName) {
    throw new Error("Organization name is required.");
  }
  if (
    db.organizations.some(
      (o) => o.name.toLowerCase() === trimmedName.toLowerCase() && o.type === input.type,
    )
  ) {
    throw new Error(`A ${input.type} named "${trimmedName}" already exists.`);
  }

  const plan =
    input.plan ?? (input.type === "university" || input.type === "college" ? "campus" : "pro");
  const defaultSeats =
    plan === "enterprise" ? 500 : plan === "campus" ? 1000 : plan === "pro" ? 50 : 5;
  const defaultStorage =
    plan === "enterprise" ? 500 : plan === "campus" ? 1000 : plan === "pro" ? 100 : 10;

  const now = new Date().toISOString();
  const record: OrganizationRecord = {
    id: `org-${Date.now()}-${crypto.randomBytes(2).toString("hex")}`,
    name: trimmedName,
    type: input.type,
    domain: (input.domain || "").trim().toLowerCase(),
    industry: (
      input.industry || (input.type === "company" ? "Technology" : "Higher Education")
    ).trim(),
    plan,
    subscriptionStatus: input.subscriptionStatus ?? "active",
    seatLimit: Math.max(1, input.seatLimit ?? defaultSeats),
    storageLimitGb: Math.max(1, input.storageLimitGb ?? defaultStorage),
    createdBy: input.createdBy,
    createdAt: now,
    updatedAt: now,
  };

  db.organizations.unshift(record);
  saveEnterpriseDb();
  return attachOrganizationUsage(record);
}

export function updateOrganization(
  orgId: string,
  updates: Partial<
    Pick<
      OrganizationRecord,
      | "name"
      | "type"
      | "domain"
      | "industry"
      | "plan"
      | "subscriptionStatus"
      | "seatLimit"
      | "storageLimitGb"
      | "adminUserId"
    >
  >,
): OrganizationWithUsage | null {
  const db = loadEnterpriseDb();
  const idx = db.organizations.findIndex((o) => o.id === orgId);
  if (idx === -1) return null;
  const existing = db.organizations[idx];
  if (!existing) return null;

  const updated: OrganizationRecord = {
    ...existing,
    ...(updates.name !== undefined ? { name: updates.name.trim() } : {}),
    ...(updates.type !== undefined ? { type: updates.type } : {}),
    ...(updates.domain !== undefined ? { domain: updates.domain.trim().toLowerCase() } : {}),
    ...(updates.industry !== undefined ? { industry: updates.industry.trim() } : {}),
    ...(updates.plan !== undefined ? { plan: updates.plan } : {}),
    ...(updates.subscriptionStatus !== undefined
      ? { subscriptionStatus: updates.subscriptionStatus }
      : {}),
    ...(updates.seatLimit !== undefined ? { seatLimit: Math.max(1, updates.seatLimit) } : {}),
    ...(updates.storageLimitGb !== undefined
      ? { storageLimitGb: Math.max(1, updates.storageLimitGb) }
      : {}),
    ...(updates.adminUserId !== undefined ? { adminUserId: updates.adminUserId } : {}),
    updatedAt: new Date().toISOString(),
  };

  db.organizations[idx] = updated;
  saveEnterpriseDb();
  return attachOrganizationUsage(updated);
}

// ============================================================================
// Enrollment Invitations & Seat Enforcement
// ============================================================================

export function createInvitation(input: {
  organizationId: string;
  organizationName: string;
  email: string;
  name: string;
  designation: string;
  memberKind: "employee" | "student" | "faculty" | "member";
  role: EnterpriseRole;
  invitedBy: string;
}): EnrollmentInvitationRecord {
  const db = loadEnterpriseDb();
  const normalizedEmail = input.email.trim().toLowerCase();
  const now = new Date().toISOString();

  const existingIdx = db.invitations.findIndex(
    (inv) =>
      inv.organizationId === input.organizationId &&
      inv.email === normalizedEmail &&
      inv.status === "pending",
  );

  const invite: EnrollmentInvitationRecord = {
    id: `inv-${Date.now()}-${crypto.randomBytes(2).toString("hex")}`,
    organizationId: input.organizationId,
    organizationName: input.organizationName,
    email: normalizedEmail,
    name: input.name.trim(),
    designation: input.designation.trim(),
    memberKind: input.memberKind,
    role: input.role,
    inviteToken: crypto.randomBytes(12).toString("hex"),
    status: "pending",
    invitedBy: input.invitedBy,
    createdAt: now,
  };

  if (existingIdx !== -1) {
    db.invitations[existingIdx] = invite;
  } else {
    db.invitations.unshift(invite);
  }
  saveEnterpriseDb();
  return invite;
}

export function listInvitations(organizationId?: string): EnrollmentInvitationRecord[] {
  const db = loadEnterpriseDb();
  if (organizationId) {
    return db.invitations.filter((inv) => inv.organizationId === organizationId);
  }
  return [...db.invitations];
}

export function findInvitationByToken(token: string): EnrollmentInvitationRecord | null {
  const db = loadEnterpriseDb();
  return (
    db.invitations.find((inv) => inv.inviteToken === token && inv.status === "pending") || null
  );
}

export function markInvitationAccepted(inviteId: string): EnrollmentInvitationRecord | null {
  const db = loadEnterpriseDb();
  const idx = db.invitations.findIndex((inv) => inv.id === inviteId);
  if (idx === -1) return null;
  const inv = db.invitations[idx];
  if (!inv) return null;
  const updated: EnrollmentInvitationRecord = {
    ...inv,
    status: "accepted",
    acceptedAt: new Date().toISOString(),
  };
  db.invitations[idx] = updated;
  saveEnterpriseDb();
  return updated;
}

// ============================================================================
// Persistent Activity Logs & Access Permissions
// ============================================================================

export function recordActivityLog(entry: {
  userId: string;
  actorName: string;
  actorEmail: string;
  userCategory: UserCategory;
  organizationId?: string | undefined;
  action: string;
  entityType: string;
  entityId: string;
  details: string;
}): EnterpriseActivityLog {
  const db = loadEnterpriseDb();
  const log: EnterpriseActivityLog = {
    id: `act-${Date.now()}-${crypto.randomBytes(2).toString("hex")}`,
    userId: entry.userId,
    actorName: entry.actorName,
    actorEmail: entry.actorEmail,
    userCategory: entry.userCategory,
    ...(entry.organizationId ? { organizationId: entry.organizationId } : {}),
    action: entry.action,
    entityType: entry.entityType,
    entityId: entry.entityId,
    details: entry.details,
    timestamp: new Date().toISOString(),
  };
  db.activityLogs.unshift(log);
  if (db.activityLogs.length > 500) {
    db.activityLogs = db.activityLogs.slice(0, 500);
  }
  saveEnterpriseDb();
  return log;
}

export function listScopedActivityLogs(user: VideoAuthor): EnterpriseActivityLog[] {
  const db = loadEnterpriseDb();
  if (isSuperAdmin(user)) {
    return [...db.activityLogs];
  }
  if (user.organizationId) {
    return db.activityLogs.filter((l) => l.organizationId === user.organizationId);
  }
  return db.activityLogs.filter((l) => l.userId === user.id && !l.organizationId);
}

export function getAccessPermissions(): AccessPermissionRule[] {
  return loadEnterpriseDb().permissions;
}

export function updateAccessPermission(
  key: string,
  roleField: keyof Pick<
    AccessPermissionRule,
    "super_admin" | "org_admin" | "creator" | "moderator" | "viewer" | "direct_user"
  >,
  enabled: boolean,
): AccessPermissionRule[] {
  const db = loadEnterpriseDb();
  db.permissions = db.permissions.map((rule) =>
    rule.key === key ? { ...rule, [roleField]: enabled } : rule,
  );
  saveEnterpriseDb();
  return db.permissions;
}

// ============================================================================
// Scoped Analytics (Platform vs Organization vs Direct Personal)
// ============================================================================

export function computeScopedAnalytics(user: VideoAuthor): {
  scope: "platform" | "organization" | "direct_personal";
  totalOrganizations: number;
  activeSubscriptions: number;
  totalMembers: number;
  directUsersCount: number;
  totalVideos: number;
  totalViews: number;
  totalStorageBytes: number;
  recentActivityCount: number;
  organizationBreakdown: Array<{
    id: string;
    name: string;
    type: OrganizationType;
    plan: SubscriptionPlan;
    subscriptionStatus: SubscriptionStatus;
    memberCount: number;
    seatLimit: number;
    videoCount: number;
    storageUsedBytes: number;
  }>;
} {
  const allUsers: SafeUserProfile[] = listRegisteredUsers();
  const orgs = listOrganizations();

  if (isSuperAdmin(user)) {
    const videos = listVideos();
    return {
      scope: "platform",
      totalOrganizations: orgs.length,
      activeSubscriptions: orgs.filter((o) => o.subscriptionStatus === "active").length,
      totalMembers: allUsers.length,
      directUsersCount: allUsers.filter((u) => u.userCategory === "direct_user").length,
      totalVideos: videos.length,
      totalViews: videos.reduce((acc, v) => acc + (v.views || 0), 0),
      totalStorageBytes: videos.reduce((acc, v) => acc + (v.fileSize || 0), 0),
      recentActivityCount: listScopedActivityLogs(user).length,
      organizationBreakdown: orgs.map((o) => ({
        id: o.id,
        name: o.name,
        type: o.type,
        plan: o.plan,
        subscriptionStatus: o.subscriptionStatus,
        memberCount: o.memberCount,
        seatLimit: o.seatLimit,
        videoCount: o.videoCount,
        storageUsedBytes: o.storageUsedBytes,
      })),
    };
  }

  if (user.organizationId) {
    const org = getOrganizationById(user.organizationId);
    const orgVideos = listVideos({ organizationId: user.organizationId });
    const orgMembers = listRegisteredUsers({ organizationId: user.organizationId });
    return {
      scope: "organization",
      totalOrganizations: org ? 1 : 0,
      activeSubscriptions: org?.subscriptionStatus === "active" ? 1 : 0,
      totalMembers: orgMembers.length,
      directUsersCount: 0,
      totalVideos: orgVideos.length,
      totalViews: orgVideos.reduce((acc, v) => acc + (v.views || 0), 0),
      totalStorageBytes: orgVideos.reduce((acc, v) => acc + (v.fileSize || 0), 0),
      recentActivityCount: listScopedActivityLogs(user).length,
      organizationBreakdown: org
        ? [
            {
              id: org.id,
              name: org.name,
              type: org.type,
              plan: org.plan,
              subscriptionStatus: org.subscriptionStatus,
              memberCount: org.memberCount,
              seatLimit: org.seatLimit,
              videoCount: org.videoCount,
              storageUsedBytes: org.storageUsedBytes,
            },
          ]
        : [],
    };
  }

  // Direct user: personal scope only
  const personalVideos = listVideos({ authorId: user.id }).filter((v) => !v.organizationId);
  return {
    scope: "direct_personal",
    totalOrganizations: 0,
    activeSubscriptions: 0,
    totalMembers: 1,
    directUsersCount: 1,
    totalVideos: personalVideos.length,
    totalViews: personalVideos.reduce((acc, v) => acc + (v.views || 0), 0),
    totalStorageBytes: personalVideos.reduce((acc, v) => acc + (v.fileSize || 0), 0),
    recentActivityCount: listScopedActivityLogs(user).length,
    organizationBreakdown: [],
  };
}
