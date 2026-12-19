import type { SafeUserProfile } from "./users";

export type CentralCandidateIdentity = {
  authUserId: string;
  candidateId: string;
  portalUserId: string;
  fullName: string;
  email: string;
  mobileNumber: string;
};

export type CentralAdminIdentity = {
  authUserId: string;
  email: string;
  fullName: string;
  role: "super_admin" | "reviewer";
};

const requestIdentities = new WeakMap<Request, CentralCandidateIdentity>();
const requestAdminIdentities = new WeakMap<Request, CentralAdminIdentity>();

export function setCentralCandidateIdentity(
  request: Request,
  identity: CentralCandidateIdentity,
): void {
  requestIdentities.set(request, identity);
}

export function getCentralCandidateIdentity(request: Request): CentralCandidateIdentity | null {
  return requestIdentities.get(request) ?? null;
}

export function setCentralAdminIdentity(request: Request, identity: CentralAdminIdentity): void {
  requestAdminIdentities.set(request, identity);
}

export function getCentralAdminIdentity(request: Request): CentralAdminIdentity | null {
  return requestAdminIdentities.get(request) ?? null;
}

export function toCentralCandidateProfile(
  identity: Pick<
    CentralCandidateIdentity,
    "portalUserId" | "candidateId" | "fullName" | "email" | "mobileNumber"
  >,
): SafeUserProfile {
  const now = new Date().toISOString();
  return {
    id: identity.portalUserId,
    name: identity.fullName,
    email: identity.email,
    phone: identity.mobileNumber,
    organization: "Candidate Portal",
    designation: "Candidate",
    role: "student",
    userCategory: "student",
    accountStatus: "active",
    authMode: "password",
    title: "Candidate",
    createdAt: now,
    updatedAt: now,
    candidateId: identity.candidateId,
  };
}

export function toCentralAdminProfile(identity: CentralAdminIdentity): SafeUserProfile {
  const now = new Date().toISOString();
  return {
    id: identity.authUserId,
    name: identity.fullName,
    email: identity.email,
    phone: "",
    organization: "TRUSTGRID Administration",
    designation: identity.role === "super_admin" ? "Super Administrator" : "Reviewer",
    role: identity.role,
    userCategory: identity.role,
    accountStatus: "active",
    authMode: "password",
    title: identity.role === "super_admin" ? "Super Administrator" : "Reviewer",
    createdAt: now,
    updatedAt: now,
  };
}
