// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { handleApiRequest } from "@/server/api";
import { normalizeCentralEmail } from "@/server/central-auth";

const candidateId = "11111111-1111-4111-8111-111111111111";
const authUserId = "22222222-2222-4222-8222-222222222222";

const user = {
  id: authUserId,
  email: "candidate@example.com",
  email_confirmed_at: "2026-01-01T00:00:00Z",
};

/** An unsigned token with the claims Supabase sets for each sign-in method. */
function session(method: "password" | "otp") {
  const claims = { sub: authUserId, aal: "aal1", amr: [{ method, timestamp: 1 }] };
  return JSON.stringify({
    access_token: `header.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.${method}`,
    refresh_token: `mock-refresh-token-${method}`,
    expires_in: 3600,
    user,
  });
}

function signIn(body: Record<string, string>, cookie = "") {
  return handleApiRequest(
    new Request("http://localhost/api/student/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        email: " Candidate@Example.COM ",
        password: "chosen-secret",
        ...body,
      }),
    }),
  );
}

const cookiesOf = (response: Response) =>
  response.headers
    .getSetCookie()
    .filter((cookie) => cookie.startsWith("loom_central_"))
    .map((cookie) => cookie.split(";")[0])
    .join("; ");

function configureCentralAuth() {
  vi.stubEnv("CENTRAL_AUTH_ENABLED", "true");
  vi.stubEnv("SUPABASE_URL", "https://central-auth.example");
  vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", "publishable-test-key");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "server-only-test-key");
}

function mockSupabaseFetch(options: { accessAllowed?: boolean } = {}) {
  const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("/auth/v1/token?grant_type=password")) {
      return new Response(session("password"), { status: 200 });
    }
    if (url.endsWith("/auth/v1/otp")) return new Response("{}", { status: 200 });
    if (url.includes("/auth/v1/logout")) return new Response(null, { status: 204 });
    if (url.endsWith("/auth/v1/verify")) {
      return String(init?.body).includes('"token":"123456"')
        ? new Response(session("otp"), { status: 200 })
        : new Response("{}", { status: 403 });
    }
    if (url.endsWith("/auth/v1/user")) {
      return new Response(JSON.stringify(user), { status: 200 });
    }
    if (url.endsWith("/rest/v1/rpc/resolve_active_platform_role")) {
      return new Response("null", { status: 200 });
    }
    if (url.endsWith("/rest/v1/rpc/resolve_candidate_app_access")) {
      return new Response(
        JSON.stringify(
          options.accessAllowed === false
            ? []
            : [
                {
                  candidate_id: candidateId,
                  portal_user_id: "legacy-portal-user-1",
                  full_name: "Test Candidate",
                  email: "candidate@example.com",
                  mobile_number: "9876543210",
                },
              ],
        ),
        { status: 200 },
      );
    }
    if (url.endsWith("/rest/v1/central_audit_logs")) {
      const requestHeaders = new Headers(init?.headers);
      expect(requestHeaders.get("Authorization")).toBe("Bearer server-only-test-key");
      return new Response(null, { status: 201 });
    }
    return new Response(null, { status: 404 });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("central candidate authentication", () => {
  it("normalizes the shared login identifier", () => {
    expect(normalizeCentralEmail("  Candidate@Example.COM  ")).toBe("candidate@example.com");
  });

  it("signs in a candidate directly with email and password without an OTP step", async () => {
    configureCentralAuth();
    mockSupabaseFetch();
    const login = await signIn({});
    const loginBody = (await login.json()) as { user: unknown };
    expect(login.status).toBe(200);
    expect(loginBody.user).toMatchObject({
      id: "legacy-portal-user-1",
      candidateId,
      email: "candidate@example.com",
    });
    expect(JSON.stringify(loginBody)).not.toContain("mock-refresh-token");
    const setCookies = login.headers
      .getSetCookie()
      .filter((cookie) => cookie.startsWith("loom_central_"));
    expect(setCookies.every((cookie) => cookie.includes("HttpOnly"))).toBe(true);
    expect(cookiesOf(login)).not.toContain("loom_central_pending=");

    const profile = await handleApiRequest(
      new Request("http://localhost/api/student/auth/me", {
        headers: { Cookie: cookiesOf(login) },
      }),
    );
    expect(await profile.json()).toMatchObject({
      authenticated: true,
      user: { id: "legacy-portal-user-1", candidateId },
    });
  });

  it("accepts a candidate session opened with the password directly", async () => {
    configureCentralAuth();
    mockSupabaseFetch();
    const { access_token: token } = JSON.parse(session("password")) as { access_token: string };
    const profile = await handleApiRequest(
      new Request("http://localhost/api/student/auth/me", {
        headers: { Cookie: `loom_central_access=${token}` },
      }),
    );
    expect(await profile.json()).toMatchObject({
      authenticated: true,
      user: { id: "legacy-portal-user-1", candidateId },
    });
  });

  it("denies login when candidate application access is not active", async () => {
    configureCentralAuth();
    mockSupabaseFetch({ accessAllowed: false });
    const response = await handleApiRequest(
      new Request("http://localhost/api/student/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "candidate@example.com", password: "chosen-secret" }),
      }),
    );

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({
      error: "Your Loom Video Portal access is not active.",
    });
    expect(response.headers.getSetCookie()).toHaveLength(0);
  });

  it("fails closed instead of using a legacy student session when central auth is enabled", async () => {
    configureCentralAuth();
    const response = await handleApiRequest(
      new Request("http://localhost/api/student/submissions", {
        headers: { Cookie: "loom_session=legacy-session" },
      }),
    );

    expect(response.status).toBe(401);
  });

  it("returns a controlled service error when server-only configuration is missing", async () => {
    vi.stubEnv("CENTRAL_AUTH_ENABLED", "true");
    vi.stubEnv("SUPABASE_URL", "");
    vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", "");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
    const response = await handleApiRequest(
      new Request("http://localhost/api/student/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "candidate@example.com", password: "chosen-secret" }),
      }),
    );

    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({
      error: "Central sign-in is temporarily unavailable. Please try again later.",
    });
  });

  it("blocks central-auth candidates from changing passwords via /api/student/auth/password", async () => {
    configureCentralAuth();
    mockSupabaseFetch();
    const login = await signIn({});
    const response = await handleApiRequest(
      new Request("http://localhost/api/student/auth/password", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: cookiesOf(login),
        },
        body: JSON.stringify({
          currentPassword: "chosen-secret",
          password: "NewPassword123",
          confirmPassword: "NewPassword123",
        }),
      }),
    );

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({
      error: "Changing passwords is disabled for candidate accounts.",
    });
  });
});
