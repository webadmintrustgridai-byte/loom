// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { handleApiRequest } from "@/server/api";

const ADMIN_ID = "33333333-3333-4333-8333-333333333333";
const student = {
  name: "Bala K",
  email: "Bala.New@Example.com",
  phone: "+91 98765 48611",
  dateOfBirth: "2004-05-31",
};

type Row = Record<string, unknown>;

/** Supabase in memory: the candidate list, the Auth accounts and the application access. */
function mockSupabase() {
  const db = { contacts: [] as Row[], users: [] as Row[], access: [] as Row[] };
  const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    const id = url.searchParams.get("id")?.replace("eq.", "");
    if (url.pathname === "/auth/v1/admin/users") {
      if (init?.method !== "POST") return reply({ users: db.users });
      const created = { id: `user-${db.users.length + 1}`, ...body };
      db.users.push(created);
      return reply(created);
    }
    if (url.pathname === "/auth/v1/user") {
      return reply({ id: ADMIN_ID, email: "admin@example.com", email_confirmed_at: "now" });
    }
    if (url.pathname === "/auth/v1/verify") {
      if (body.token !== "123456") return reply({ error_code: "otp_expired" }, 403);
      const user = db.users.find((u) => u["email"] === body.email);
      if (user) user["email_confirmed_at"] = "now";
      return reply({
        access_token: `h.${Buffer.from(JSON.stringify({ sub: user?.["id"] ?? "user-1", amr: [{ method: "otp" }], aal: "aal1" })).toString("base64url")}.s`,
        refresh_token: "r1",
        expires_in: 3600,
        user: user ?? { id: "user-1", email: body.email },
      });
    }
    switch (url.pathname.split("/").pop()) {
      case "resolve_active_platform_role":
        return reply("super_admin");
      case "link_central_candidate": {
        const found = db.contacts.find((c) => c["email"] === body.p_email);
        if (found || !body.p_full_name) return reply(found?.["id"] ?? null);
        const added = {
          id: "11111111-1111-4111-8111-111111111111",
          full_name: body.p_full_name,
          email: body.p_email,
          mobile_number: body.p_mobile_number,
          date_of_birth: body.p_date_of_birth,
          auth_user_id: null,
          account_status: "pending",
        };
        db.contacts.push(added);
        return reply(added.id);
      }
      case "student_contacts":
        if (init?.method === "PATCH") {
          Object.assign(db.contacts.find((c) => c["id"] === id) ?? {}, body);
          return new Response(null, { status: 204 });
        }
        return reply(id ? db.contacts.filter((c) => c["id"] === id) : db.contacts);
      case "candidate_app_access":
        db.access.push(...(body as Row[]));
        return new Response(null, { status: 201 });
      default:
        return new Response(null, { status: 201 });
    }
  });
  vi.stubGlobal("fetch", fetchMock);
  vi.stubEnv("CENTRAL_AUTH_ENABLED", "true");
  vi.stubEnv("SUPABASE_URL", "https://central-auth.example");
  vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", "publishable-test-key");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "server-only-test-key");
  return db;
}

async function post(path: string, body: unknown, cookie = "") {
  const response = await handleApiRequest(
    new Request(`http://localhost${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify(body),
    }),
  );
  return {
    status: response.status,
    cookies: response.headers.getSetCookie(),
    ...(await response.json()),
  };
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("student sign-up", () => {
  it("creates one central account with the password made from the details and reveals it once after email verification", async () => {
    const db = mockSupabase();
    const result = await post("/api/student/auth/register", student);

    expect(result).toMatchObject({
      status: 201,
      success: true,
      user: null,
      step: "signup_email_code",
    });
    expect(result.cookies.join()).not.toContain("loom_central_access");
    expect(JSON.stringify(result)).not.toContain("BALA861131");
    expect(db.users).toHaveLength(1);
    expect(db.users[0]).toMatchObject({
      email: "bala.new@example.com",
      password: "BALA861131",
      email_confirm: false,
    });
    expect(db.contacts[0]).toMatchObject({ auth_user_id: "user-1", account_status: "active" });
    expect(db.access).toHaveLength(4);

    const pendingCookie = result.cookies
      .filter((c: string) => c.startsWith("loom_central_pending="))
      .map((c: string) => c.split(";")[0])
      .join("; ");

    const badVerify = await post("/api/student/auth/verify-signup", { code: "000000" }, pendingCookie);
    expect(badVerify.status).toBe(401);
    expect(JSON.stringify(badVerify)).not.toContain("BALA861131");

    const verified = await post("/api/student/auth/verify-signup", { code: "123456" }, pendingCookie);
    expect(verified).toMatchObject({
      status: 200,
      success: true,
      verified: true,
      email: "bala.new@example.com",
      generatedPassword: "BALA861131",
      message: "Use these credentials to log in to all four applications.",
    });

    const again = await post("/api/student/auth/register", { ...student, name: "Someone Else" });
    expect(again.status).toBe(409);
    expect(db.users).toHaveLength(1);
    expect(db.contacts[0]).toMatchObject({ full_name: "Bala K" });
  });

  it("names the detail that has to be corrected", async () => {
    const db = mockSupabase();
    const fieldErrorsOf = async (change: Partial<typeof student>) =>
      Object.keys(
        (await post("/api/student/auth/register", { ...student, ...change })).fieldErrors ?? {},
      );
    expect(await fieldErrorsOf({ name: "Al" })).toEqual(["name"]);
    expect(await fieldErrorsOf({ phone: "9876543" })).toEqual(["phone"]);
    expect(await fieldErrorsOf({ dateOfBirth: "" })).toEqual(["dateOfBirth"]);
    expect(await fieldErrorsOf({ email: "bala" })).toEqual(["email"]);
    expect(db.contacts).toHaveLength(0);
  });

  it("gives a student added by the Super Admin the same kind of account", async () => {
    const db = mockSupabase();
    const claims = { sub: ADMIN_ID, aal: "aal2", amr: [{ method: "totp" }] };
    const token = `h.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.s`;
    const add = (body: unknown) => post("/api/admin/users", body, `loom_central_access=${token}`);

    const missing = await add({ ...student, dateOfBirth: "", role: "student" });
    expect(missing).toMatchObject({
      status: 400,
      fieldErrors: { dateOfBirth: expect.any(String) },
    });
    const created = await add({ ...student, role: "student" });
    expect(created).toMatchObject({ status: 201, user: { email: "bala.new@example.com" } });
    expect(JSON.stringify(created)).not.toContain("BALA861131");
    expect(db.users[0]).toMatchObject({ password: "BALA861131" });
    expect((await post("/api/admin/users", { ...student, role: "student" })).status).toBe(401);
  });

  it("makes the same password while the central sign-in is off", async () => {
    vi.stubEnv("CENTRAL_AUTH_ENABLED", "false");
    const local = { ...student, email: "bala.local@example.com", phone: "+91 90000 18611" };
    const created = await post("/api/student/auth/register", local);
    expect(created).toMatchObject({ status: 201, user: { email: local.email } });
    const login = { email: local.email, password: "BALA861131" };
    expect((await post("/api/student/auth/login", login)).status).toBe(200);
  });
});
