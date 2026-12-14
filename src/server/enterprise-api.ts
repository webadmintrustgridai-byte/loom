import { getAuthenticatedUser } from "./auth";
import {
  canAccessOrganization,
  canManageOrganization,
  computeScopedAnalytics,
  createInvitation,
  createOrganization,
  findInvitationByToken,
  getAccessPermissions,
  getOrganizationById,
  isOrgAdmin,
  isSuperAdmin,
  listInvitations,
  listOrganizations,
  listScopedActivityLogs,
  markInvitationAccepted,
  recordActivityLog,
  updateAccessPermission,
  updateOrganization,
  type AccessPermissionRule,
  type SubscriptionPlan,
  type SubscriptionStatus,
} from "./enterprise";
import { syncUserToGoogleSheets } from "./sheets";
import type { EnterpriseRole, OrganizationType } from "./types";
import {
  createRegisteredUser,
  findUserByEmail,
  findUserById,
  listRegisteredUsers,
  updateRegisteredUser,
} from "./users";

const EMAIL_REGEX = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;
const VALID_ORG_TYPES = new Set<OrganizationType>(["company", "college", "university", "firm"]);
const VALID_MEMBER_ROLES = new Set<EnterpriseRole>(["org_admin", "creator", "moderator", "viewer"]);

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function err(message: string, status = 400): Response {
  return json({ error: message }, status);
}

/**
 * Handles /api/enterprise/* endpoints for Super Admin, Organization Admins,
 * Company/College/University/Firm Members, and Direct Users.
 */
export async function handleEnterpriseApiRequest(
  request: Request,
  url: URL,
  method: string,
): Promise<Response | null> {
  const pathname = url.pathname;
  if (!pathname.startsWith("/api/enterprise/")) return null;

  const caller = getAuthenticatedUser(request);

  // 1. GET/POST /api/enterprise/organizations
  if (pathname === "/api/enterprise/organizations" && method === "GET") {
    const typeFilter = url.searchParams.get("type") || undefined;
    if (isSuperAdmin(caller)) {
      return json({
        organizations: listOrganizations(typeFilter),
        scope: "platform",
      });
    }
    if (caller.organizationId) {
      const ownOrg = getOrganizationById(caller.organizationId);
      return json({
        organizations: ownOrg ? [ownOrg] : [],
        scope: "organization",
      });
    }
    return json({ organizations: [], scope: "direct_personal" });
  }

  if (pathname === "/api/enterprise/organizations" && method === "POST") {
    if (!isSuperAdmin(caller)) {
      return err("Forbidden: Only Super Admins can register organizations.", 403);
    }

    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) return err("Invalid JSON payload.", 400);

    const name = typeof body["name"] === "string" ? body["name"].trim() : "";
    const rawType =
      typeof body["type"] === "string" ? body["type"].trim().toLowerCase() : "company";
    if (!VALID_ORG_TYPES.has(rawType as OrganizationType)) {
      return err("Organization type must be company, college, university, or firm.", 400);
    }
    const orgType = rawType as OrganizationType;
    if (!name) return err("Organization name is required.", 400);

    const plan = typeof body["plan"] === "string" ? (body["plan"] as SubscriptionPlan) : undefined;
    const subscriptionStatus =
      typeof body["subscriptionStatus"] === "string"
        ? (body["subscriptionStatus"] as SubscriptionStatus)
        : "active";
    const seatLimit = typeof body["seatLimit"] === "number" ? body["seatLimit"] : undefined;
    const storageLimitGb =
      typeof body["storageLimitGb"] === "number" ? body["storageLimitGb"] : undefined;

    // Optional initial Organization Admin creation
    const adminName = typeof body["adminName"] === "string" ? body["adminName"].trim() : "";
    const adminEmail =
      typeof body["adminEmail"] === "string" ? body["adminEmail"].trim().toLowerCase() : "";
    const adminPassword = typeof body["adminPassword"] === "string" ? body["adminPassword"] : "";
    const adminPhone = typeof body["adminPhone"] === "string" ? body["adminPhone"].trim() : "";
    const adminDesignation =
      typeof body["adminDesignation"] === "string" && body["adminDesignation"].trim()
        ? body["adminDesignation"].trim()
        : `${orgType.charAt(0).toUpperCase() + orgType.slice(1)} Administrator`;

    if (adminEmail) {
      if (!EMAIL_REGEX.test(adminEmail))
        return err("Valid Organization Admin email is required.", 400);
      if (!adminName || adminPassword.length < 6) {
        return err("Organization Admin name and password (6+ chars) are required.", 400);
      }
      if (findUserByEmail(adminEmail)) {
        return err("Organization Admin email is already registered.", 409);
      }
    }

    try {
      let org = createOrganization({
        name,
        type: orgType,
        domain: typeof body["domain"] === "string" ? body["domain"] : "",
        industry: typeof body["industry"] === "string" ? body["industry"] : "",
        plan,
        subscriptionStatus,
        seatLimit,
        storageLimitGb,
        createdBy: caller.id,
      });

      let orgAdmin = null;
      if (adminEmail) {
        orgAdmin = createRegisteredUser({
          name: adminName,
          email: adminEmail,
          phone: adminPhone || "N/A",
          organization: org.name,
          organizationId: org.id,
          designation: adminDesignation,
          password: adminPassword,
          role: "org_admin",
          userCategory: "organization",
          invitedBy: caller.id,
        });
        org = updateOrganization(org.id, { adminUserId: orgAdmin.id }) ?? org;
        await syncUserToGoogleSheets("register", orgAdmin);
      }

      recordActivityLog({
        userId: caller.id,
        actorName: caller.name,
        actorEmail: caller.email,
        userCategory: caller.userCategory || "super_admin",
        organizationId: org.id,
        action: "organization.registered",
        entityType: "Organization",
        entityId: org.id,
        details: `Registered ${org.type} "${org.name}" (${org.plan}, ${org.seatLimit} seats)`,
      });

      return json({ success: true, organization: org, orgAdmin }, 201);
    } catch (e) {
      return err(e instanceof Error ? e.message : "Failed to register organization.", 400);
    }
  }

  // 2. PATCH /api/enterprise/organizations/:orgId
  const orgMatch = pathname.match(/^\/api\/enterprise\/organizations\/([^/]+)$/);
  if (orgMatch && orgMatch[1]) {
    const orgId = orgMatch[1];
    const org = getOrganizationById(orgId);
    if (!org) return err("Organization not found.", 404);

    if (method === "GET") {
      if (!canAccessOrganization(caller, orgId)) {
        return err("Forbidden: You do not have access to this organization.", 403);
      }
      return json({ organization: org });
    }

    if (method === "PATCH") {
      if (!canManageOrganization(caller, orgId)) {
        return err("Forbidden: You do not have permission to update this organization.", 403);
      }
      const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
      if (!body) return err("Invalid JSON payload.", 400);

      // Only Super Admin can alter subscription plan, status, seatLimit, or storageLimitGb
      const superUpdates = isSuperAdmin(caller)
        ? {
            ...(typeof body["plan"] === "string" ? { plan: body["plan"] as SubscriptionPlan } : {}),
            ...(typeof body["subscriptionStatus"] === "string"
              ? { subscriptionStatus: body["subscriptionStatus"] as SubscriptionStatus }
              : {}),
            ...(typeof body["seatLimit"] === "number" ? { seatLimit: body["seatLimit"] } : {}),
            ...(typeof body["storageLimitGb"] === "number"
              ? { storageLimitGb: body["storageLimitGb"] }
              : {}),
            ...(typeof body["type"] === "string" &&
            VALID_ORG_TYPES.has(body["type"] as OrganizationType)
              ? { type: body["type"] as OrganizationType }
              : {}),
          }
        : {};

      const updated = updateOrganization(orgId, {
        ...(typeof body["name"] === "string" && body["name"].trim()
          ? { name: body["name"].trim() }
          : {}),
        ...(typeof body["domain"] === "string" ? { domain: body["domain"] } : {}),
        ...(typeof body["industry"] === "string" ? { industry: body["industry"] } : {}),
        ...superUpdates,
      });

      if (updated) {
        recordActivityLog({
          userId: caller.id,
          actorName: caller.name,
          actorEmail: caller.email,
          userCategory: caller.userCategory || "organization",
          organizationId: orgId,
          action: "organization.updated",
          entityType: "Organization",
          entityId: orgId,
          details: `Updated organization "${updated.name}" settings/subscription`,
        });
      }
      return json({ success: true, organization: updated });
    }
  }

  // 3. POST /api/enterprise/organizations/:orgId/admins (Super Admin creates Organization Admin)
  const adminMatch = pathname.match(/^\/api\/enterprise\/organizations\/([^/]+)\/admins$/);
  if (adminMatch && adminMatch[1] && method === "POST") {
    if (!isSuperAdmin(caller)) {
      return err("Forbidden: Only Super Admins can create organization administrators.", 403);
    }
    const orgId = adminMatch[1];
    const org = getOrganizationById(orgId);
    if (!org) return err("Organization not found.", 404);

    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) return err("Invalid JSON payload.", 400);

    const name = typeof body["name"] === "string" ? body["name"].trim() : "";
    const email = typeof body["email"] === "string" ? body["email"].trim().toLowerCase() : "";
    const password = typeof body["password"] === "string" ? body["password"] : "";
    const phone = typeof body["phone"] === "string" ? body["phone"].trim() : "N/A";
    const designation =
      typeof body["designation"] === "string" && body["designation"].trim()
        ? body["designation"].trim()
        : "Organization Admin";

    if (!name || !EMAIL_REGEX.test(email) || password.length < 6) {
      return err("Name, valid Email ID, and Password (6+ chars) are required.", 400);
    }
    if (findUserByEmail(email)) {
      return err("An account with this email already exists.", 409);
    }

    const adminUser = createRegisteredUser({
      name,
      email,
      phone,
      organization: org.name,
      organizationId: org.id,
      designation,
      password,
      role: "org_admin",
      userCategory: "organization",
      invitedBy: caller.id,
    });
    updateOrganization(org.id, { adminUserId: adminUser.id });
    await syncUserToGoogleSheets("register", adminUser);

    recordActivityLog({
      userId: caller.id,
      actorName: caller.name,
      actorEmail: caller.email,
      userCategory: caller.userCategory || "super_admin",
      organizationId: org.id,
      action: "org_admin.created",
      entityType: "Users",
      entityId: adminUser.id,
      details: `Created Organization Admin ${adminUser.email} for "${org.name}"`,
    });

    return json({ success: true, user: adminUser, organization: getOrganizationById(org.id) }, 201);
  }

  // 4. GET/POST /api/enterprise/organizations/:orgId/members & /enroll
  const membersMatch = pathname.match(
    /^\/api\/enterprise\/organizations\/([^/]+)\/(members|enroll)$/,
  );
  if (membersMatch && membersMatch[1] && membersMatch[2]) {
    const orgId = membersMatch[1];
    const sub = membersMatch[2];
    const org = getOrganizationById(orgId);
    if (!org) return err("Organization not found.", 404);

    if (sub === "members" && method === "GET") {
      if (!canAccessOrganization(caller, orgId)) {
        return err("Forbidden: Cross-organization data access is strictly prohibited.", 403);
      }
      const members = listRegisteredUsers({ organizationId: orgId });
      const invitations = canManageOrganization(caller, orgId) ? listInvitations(orgId) : [];
      return json({ organization: org, members, invitations });
    }

    if ((sub === "enroll" || sub === "members") && method === "POST") {
      if (!canManageOrganization(caller, orgId)) {
        return err(
          "Forbidden: Only Super Admin or this organization's Admin can enroll members.",
          403,
        );
      }
      if (org.subscriptionStatus === "suspended") {
        return err("Organization subscription is suspended.", 403);
      }

      const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
      if (!body) return err("Invalid JSON payload.", 400);

      const name = typeof body["name"] === "string" ? body["name"].trim() : "";
      const email = typeof body["email"] === "string" ? body["email"].trim().toLowerCase() : "";
      const phone = typeof body["phone"] === "string" ? body["phone"].trim() : "";
      const designation =
        typeof body["designation"] === "string" && body["designation"].trim()
          ? body["designation"].trim()
          : org.type === "college" || org.type === "university"
            ? "Student"
            : "Employee";
      const memberKind =
        body["memberKind"] === "student" ||
        body["memberKind"] === "faculty" ||
        body["memberKind"] === "member"
          ? body["memberKind"]
          : org.type === "college" || org.type === "university"
            ? "student"
            : "employee";
      const rawRole = typeof body["role"] === "string" ? body["role"] : "creator";
      const role: EnterpriseRole = VALID_MEMBER_ROLES.has(rawRole as EnterpriseRole)
        ? (rawRole as EnterpriseRole)
        : "creator";
      const password = typeof body["password"] === "string" ? body["password"] : "";

      if (!name || !EMAIL_REGEX.test(email)) {
        return err("Valid Name and Email ID are required.", 400);
      }

      const currentMembers = listRegisteredUsers({ organizationId: orgId });
      if (currentMembers.length >= org.seatLimit) {
        return err(
          `Organization seat limit (${org.seatLimit}) reached. Upgrade subscription to enroll more users.`,
          403,
        );
      }

      if (findUserByEmail(email)) {
        return err("An account with this email address already exists.", 409);
      }

      // Direct account creation when password is supplied, or invitation token when omitted
      if (password) {
        if (password.length < 6) {
          return err("Password must be at least 6 characters long.", 400);
        }
        const member = createRegisteredUser({
          name,
          email,
          phone: phone || "N/A",
          organization: org.name,
          organizationId: org.id,
          designation,
          password,
          role,
          userCategory: "organization",
          invitedBy: caller.id,
        });
        await syncUserToGoogleSheets("register", member);

        recordActivityLog({
          userId: caller.id,
          actorName: caller.name,
          actorEmail: caller.email,
          userCategory: caller.userCategory || "organization",
          organizationId: org.id,
          action: "member.enrolled",
          entityType: "Users",
          entityId: member.id,
          details: `Enrolled ${memberKind} ${member.email} (${role}) into "${org.name}"`,
        });

        return json(
          { success: true, mode: "created", member, organization: getOrganizationById(orgId) },
          201,
        );
      }

      const invitation = createInvitation({
        organizationId: org.id,
        organizationName: org.name,
        email,
        name,
        designation,
        memberKind,
        role,
        invitedBy: caller.id,
      });

      recordActivityLog({
        userId: caller.id,
        actorName: caller.name,
        actorEmail: caller.email,
        userCategory: caller.userCategory || "organization",
        organizationId: org.id,
        action: "member.invited",
        entityType: "Invitations",
        entityId: invitation.id,
        details: `Invited ${memberKind} ${invitation.email} (${role}) to "${org.name}"`,
      });

      return json({ success: true, mode: "invited", invitation }, 201);
    }
  }

  // 5. PATCH /api/enterprise/organizations/:orgId/members/:userId (Assign role / manage member)
  const memberUpdateMatch = pathname.match(
    /^\/api\/enterprise\/organizations\/([^/]+)\/members\/([^/]+)$/,
  );
  if (memberUpdateMatch && memberUpdateMatch[1] && memberUpdateMatch[2] && method === "PATCH") {
    const orgId = memberUpdateMatch[1];
    const targetUserId = memberUpdateMatch[2];
    if (!canManageOrganization(caller, orgId)) {
      return err(
        "Forbidden: You do not have permission to manage members in this organization.",
        403,
      );
    }

    const target = findUserById(targetUserId);
    if (!target || target.organizationId !== orgId) {
      return err("Member not found in this organization.", 404);
    }

    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) return err("Invalid JSON payload.", 400);

    const roleUpdate =
      typeof body["role"] === "string" && VALID_MEMBER_ROLES.has(body["role"] as EnterpriseRole)
        ? (body["role"] as EnterpriseRole)
        : undefined;
    const statusUpdate =
      body["accountStatus"] === "active" || body["accountStatus"] === "suspended"
        ? body["accountStatus"]
        : undefined;

    const updated = updateRegisteredUser(targetUserId, {
      ...(roleUpdate ? { role: roleUpdate } : {}),
      ...(statusUpdate ? { accountStatus: statusUpdate } : {}),
      ...(typeof body["designation"] === "string" && body["designation"].trim()
        ? { designation: body["designation"].trim() }
        : {}),
    });

    if (updated) {
      recordActivityLog({
        userId: caller.id,
        actorName: caller.name,
        actorEmail: caller.email,
        userCategory: caller.userCategory || "organization",
        organizationId: orgId,
        action: "member.updated",
        entityType: "Users",
        entityId: targetUserId,
        details: `Updated ${updated.email}: role=${updated.role}, status=${updated.accountStatus}`,
      });
    }

    return json({ success: true, member: updated });
  }

  // 6. POST /api/enterprise/invitations/accept (Invited employee/student activates account)
  if (pathname === "/api/enterprise/invitations/accept" && method === "POST") {
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) return err("Invalid JSON payload.", 400);

    const inviteToken = typeof body["inviteToken"] === "string" ? body["inviteToken"].trim() : "";
    const password = typeof body["password"] === "string" ? body["password"] : "";
    const phone = typeof body["phone"] === "string" ? body["phone"].trim() : "";

    const invite = findInvitationByToken(inviteToken);
    if (!invite) {
      return err("Invitation token is invalid or has already been used.", 404);
    }
    if (password.length < 6) {
      return err("Password must be at least 6 characters long.", 400);
    }
    if (findUserByEmail(invite.email)) {
      return err("An account with this invited email already exists.", 409);
    }

    const member = createRegisteredUser({
      name:
        typeof body["name"] === "string" && body["name"].trim() ? body["name"].trim() : invite.name,
      email: invite.email,
      phone: phone || "N/A",
      organization: invite.organizationName,
      organizationId: invite.organizationId,
      designation: invite.designation,
      password,
      role: invite.role,
      userCategory: "organization",
      invitedBy: invite.invitedBy,
    });
    markInvitationAccepted(invite.id);
    await syncUserToGoogleSheets("register", member);

    recordActivityLog({
      userId: member.id,
      actorName: member.name,
      actorEmail: member.email,
      userCategory: "organization",
      organizationId: invite.organizationId,
      action: "invitation.accepted",
      entityType: "Users",
      entityId: member.id,
      details: `${member.email} accepted invitation to "${invite.organizationName}"`,
    });

    return json({ success: true, user: member }, 201);
  }

  // 7. GET /api/enterprise/users & PATCH /api/enterprise/users/:id (Super Admin platform users)
  if (pathname === "/api/enterprise/users" && method === "GET") {
    if (!isSuperAdmin(caller)) {
      return err("Forbidden: Only Super Admins can list all platform users.", 403);
    }
    const categoryParam = url.searchParams.get("userCategory");
    const validCat =
      categoryParam === "super_admin" ||
      categoryParam === "organization" ||
      categoryParam === "direct_user"
        ? categoryParam
        : undefined;
    return json({ users: listRegisteredUsers({ userCategory: validCat }) });
  }

  const platformUserMatch = pathname.match(/^\/api\/enterprise\/users\/([^/]+)$/);
  if (platformUserMatch && platformUserMatch[1] && method === "PATCH") {
    if (!isSuperAdmin(caller)) {
      return err("Forbidden: Only Super Admins can modify platform accounts.", 403);
    }
    const userId = platformUserMatch[1];
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) return err("Invalid JSON payload.", 400);

    const updated = updateRegisteredUser(userId, {
      ...(typeof body["role"] === "string" ? { role: body["role"] as EnterpriseRole } : {}),
      ...(body["accountStatus"] === "active" || body["accountStatus"] === "suspended"
        ? { accountStatus: body["accountStatus"] }
        : {}),
    });
    if (!updated) return err("User not found.", 404);

    recordActivityLog({
      userId: caller.id,
      actorName: caller.name,
      actorEmail: caller.email,
      userCategory: caller.userCategory || "super_admin",
      organizationId: updated.organizationId,
      action: "platform_user.updated",
      entityType: "Users",
      entityId: userId,
      details: `Super Admin updated ${updated.email} (role=${updated.role}, status=${updated.accountStatus})`,
    });
    return json({ success: true, user: updated });
  }

  // 8. GET /api/enterprise/analytics (Scoped: Platform / Organization / Direct Personal)
  if (pathname === "/api/enterprise/analytics" && method === "GET") {
    return json(computeScopedAnalytics(caller));
  }

  // 9. GET /api/enterprise/activity-logs (Scoped: Platform / Organization / Direct Personal)
  if (pathname === "/api/enterprise/activity-logs" && method === "GET") {
    return json({
      logs: listScopedActivityLogs(caller),
      scope: isSuperAdmin(caller)
        ? "platform"
        : caller.organizationId
          ? "organization"
          : "direct_personal",
    });
  }

  // 10. GET/PATCH /api/enterprise/permissions (Super Admin updates role access matrix)
  if (pathname === "/api/enterprise/permissions" && method === "GET") {
    return json({ permissions: getAccessPermissions() });
  }

  if (pathname === "/api/enterprise/permissions" && method === "PATCH") {
    if (!isSuperAdmin(caller)) {
      return err("Forbidden: Only Super Admins can change platform access permissions.", 403);
    }
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) return err("Invalid JSON payload.", 400);

    const key = typeof body["key"] === "string" ? body["key"] : "";
    const roleField = typeof body["role"] === "string" ? body["role"] : "";
    const enabled = typeof body["enabled"] === "boolean" ? body["enabled"] : null;
    const allowedFields = new Set([
      "super_admin",
      "org_admin",
      "creator",
      "moderator",
      "viewer",
      "direct_user",
    ]);

    if (!key || !allowedFields.has(roleField) || enabled === null) {
      return err("Valid permission key, role, and boolean enabled flag are required.", 400);
    }

    const updated = updateAccessPermission(
      key,
      roleField as keyof Pick<
        AccessPermissionRule,
        "super_admin" | "org_admin" | "creator" | "moderator" | "viewer" | "direct_user"
      >,
      enabled,
    );

    recordActivityLog({
      userId: caller.id,
      actorName: caller.name,
      actorEmail: caller.email,
      userCategory: caller.userCategory || "super_admin",
      action: "permissions.updated",
      entityType: "Permissions",
      entityId: key,
      details: `Set ${key}.${roleField} = ${enabled}`,
    });

    return json({ success: true, permissions: updated });
  }

  return err(`Enterprise endpoint not found: ${method} ${pathname}`, 404);
}
