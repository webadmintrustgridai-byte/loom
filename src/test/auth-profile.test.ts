import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { hashPassword, verifyPassword } from "@/server/users";
import { createSessionToken, SessionConfigurationError } from "@/server/auth";
import { handleApiRequest } from "@/server/api";
import { getDefaultDataFilePath } from "@/server/json-persistence";

describe("User Registration, Authentication & Profile Management", () => {
  it("rejects student registration without a password", async () => {
    const res = await handleApiRequest(
      new Request("http://localhost/api/student/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "Passwordless Student",
          email: `passwordless.${Date.now()}@example.com`,
          phone: "+91 98765 00001",
        }),
      }),
    );
    expect(res.status).toBe(400);
  });

  it("uses a writable temporary directory for default data files on Vercel", () => {
    const previousVercel = process.env["VERCEL"];
    process.env["VERCEL"] = "1";
    try {
      expect(getDefaultDataFilePath("users-db.json")).toBe(
        path.join(os.tmpdir(), "loom-studio", "users-db.json"),
      );
    } finally {
      if (previousVercel === undefined) delete process.env["VERCEL"];
      else process.env["VERCEL"] = previousVercel;
    }
  });

  it("hashes passwords with scrypt and verifies them securely without storing plaintext", () => {
    const hash = hashPassword("SecretPass123!");
    expect(hash).toContain(":");
    expect(hash).not.toContain("SecretPass123!");
    expect(verifyPassword("SecretPass123!", hash)).toBe(true);
    expect(verifyPassword("WrongPass", hash)).toBe(false);
  });

  it("registers, prevents duplicate email, logs in, restores session, updates profile, and logs out", async () => {
    // Use isolated temp users DB for test
    const tmpFile = path.join(os.tmpdir(), `loom-users-test-${Date.now()}.json`);
    process.env["USERS_DATABASE_FILE"] = tmpFile;

    const uniqueEmail = `test.${Date.now()}@example.com`;

    try {
      // 1. Validation: mismatched passwords
      const badPassRes = await handleApiRequest(
        new Request("http://localhost/api/auth/register", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: "Jane Doe",
            email: uniqueEmail,
            phone: "+1 555 123 4567",
            organization: "Acme Studio",
            designation: "Lead Designer",
            password: "Password123",
            confirmPassword: "DifferentPassword",
          }),
        }),
      );
      expect(badPassRes.status).toBe(400);

      // 2. Valid registration
      const regRes = await handleApiRequest(
        new Request("http://localhost/api/auth/register", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: "Jane Doe",
            email: uniqueEmail,
            phone: "+1 555 123 4567",
            organization: "Acme Studio",
            designation: "Lead Designer",
            password: "Password123",
            confirmPassword: "Password123",
            role: "creator",
          }),
        }),
      );
      expect(regRes.status).toBe(201);
      const regData = (await regRes.json()) as {
        success: boolean;
        user: Record<string, unknown>;
      };
      expect(regData.success).toBe(true);
      expect(regData.user["email"]).toBe(uniqueEmail);
      expect(regData.user["passwordHash"]).toBeUndefined();

      const setCookie = regRes.headers.get("set-cookie") || "";
      expect(setCookie).toContain("loom_session=");
      expect(setCookie).toContain("HttpOnly");

      // 3. Prevent duplicate email registration
      const dupRes = await handleApiRequest(
        new Request("http://localhost/api/auth/register", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: "Jane Duplicate",
            email: uniqueEmail,
            phone: "+1 555 000 0000",
            organization: "Acme Studio",
            designation: "Engineer",
            password: "Password123",
            confirmPassword: "Password123",
          }),
        }),
      );
      expect(dupRes.status).toBe(409);

      // 4. Reject invalid login password
      const badLoginRes = await handleApiRequest(
        new Request("http://localhost/api/auth/login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email: uniqueEmail, password: "WrongPassword" }),
        }),
      );
      expect(badLoginRes.status).toBe(401);

      // 5. Valid login & session cookie
      const loginRes = await handleApiRequest(
        new Request("http://localhost/api/auth/login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email: uniqueEmail, password: "Password123" }),
        }),
      );
      expect(loginRes.status).toBe(200);
      const sessionCookie = (loginRes.headers.get("set-cookie") || "").split(";")[0] || "";
      expect(sessionCookie).toContain("loom_session=");

      // 6. GET /api/auth/me restores user from HttpOnly session cookie
      const meRes = await handleApiRequest(
        new Request("http://localhost/api/auth/me", {
          method: "GET",
          headers: { Cookie: sessionCookie },
        }),
      );
      expect(meRes.status).toBe(200);
      const meData = (await meRes.json()) as {
        authenticated: boolean;
        user: Record<string, unknown>;
      };
      expect(meData.authenticated).toBe(true);
      expect(meData.user["name"]).toBe("Jane Doe");
      expect(meData.user["organization"]).toBe("Acme Studio");
      expect(meData.user["passwordHash"]).toBeUndefined();

      // 7. PATCH /api/profile updates user profile
      const patchRes = await handleApiRequest(
        new Request("http://localhost/api/profile", {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
            Cookie: sessionCookie,
            Origin: "http://localhost",
          },
          body: JSON.stringify({
            name: "Jane Smith",
            designation: "Principal Designer",
          }),
        }),
      );
      expect(patchRes.status).toBe(200);
      const patchData = (await patchRes.json()) as {
        success: boolean;
        user: Record<string, unknown>;
      };
      expect(patchData.success).toBe(true);
      expect(patchData.user["name"]).toBe("Jane Smith");
      expect(patchData.user["designation"]).toBe("Principal Designer");

      // 8. POST /api/auth/logout clears session cookie
      const logoutRes = await handleApiRequest(
        new Request("http://localhost/api/auth/logout", {
          method: "POST",
          headers: { Cookie: sessionCookie, Origin: "http://localhost" },
        }),
      );
      expect(logoutRes.status).toBe(200);
      expect(logoutRes.headers.get("set-cookie")).toContain("Max-Age=0");
    } finally {
      if (fs.existsSync(tmpFile)) {
        fs.unlinkSync(tmpFile);
      }
    }
  });

  it("displays Ruba for the default admin persona consistently across login, session restore, and logout/re-login", async () => {
    const demoRes = await handleApiRequest(
      new Request("http://localhost/api/auth/demo", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ role: "admin" }),
      }),
    );
    expect(demoRes.status).toBe(200);
    const demoData = (await demoRes.json()) as { success: boolean };
    expect(demoData.success).toBe(true);

    const cookie = (demoRes.headers.get("set-cookie") || "").split(";")[0] || "";
    const meRes = await handleApiRequest(
      new Request("http://localhost/api/auth/me", {
        method: "GET",
        headers: { Cookie: cookie },
      }),
    );
    expect(meRes.status).toBe(200);
    const meData = (await meRes.json()) as {
      authenticated: boolean;
      user: { id: string; name: string; email: string };
    };
    expect(meData.authenticated).toBe(true);
    expect(meData.user.id).toBe("u-1");
    expect(meData.user.name).toBe("Ruba");
    expect(meData.user.email).toBe("studio@trustgrid.ai");

    const logoutRes = await handleApiRequest(
      new Request("http://localhost/api/auth/logout", {
        method: "POST",
        headers: { Cookie: cookie, Origin: "http://localhost" },
      }),
    );
    expect(logoutRes.status).toBe(200);

    const reloginRes = await handleApiRequest(
      new Request("http://localhost/api/auth/demo", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ role: "admin" }),
      }),
    );
    expect(reloginRes.status).toBe(200);
    const reloginCookie = (reloginRes.headers.get("set-cookie") || "").split(";")[0] || "";
    const meAfterRes = await handleApiRequest(
      new Request("http://localhost/api/auth/me", {
        method: "GET",
        headers: { Cookie: reloginCookie },
      }),
    );
    const meAfterData = (await meAfterRes.json()) as { user: { name: string } };
    expect(meAfterData.user.name).toBe("Ruba");
  });

  it("rejects demo login and caller-supplied identities in production", async () => {
    const previousNodeEnv = process.env["NODE_ENV"];
    process.env["NODE_ENV"] = "production";

    try {
      const demoRes = await handleApiRequest(
        new Request("https://app.example.test/api/auth/demo", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ role: "admin" }),
        }),
      );
      expect(demoRes.status).toBe(404);

      const statsRes = await handleApiRequest(
        new Request("https://app.example.test/api/stats", {
          headers: { Authorization: "Bearer u-1" },
        }),
      );
      expect(statsRes.status).toBe(401);
    } finally {
      if (previousNodeEnv === undefined) delete process.env["NODE_ENV"];
      else process.env["NODE_ENV"] = previousNodeEnv;
    }
  });

  it("keeps app modules loadable without a production secret and rejects signing clearly", () => {
    const previousNodeEnv = process.env["NODE_ENV"];
    const previousSessionSecret = process.env["SESSION_SECRET"];
    process.env["NODE_ENV"] = "production";
    delete process.env["SESSION_SECRET"];

    try {
      expect(() => createSessionToken("student-1", "creator")).toThrow(SessionConfigurationError);
    } finally {
      if (previousNodeEnv === undefined) delete process.env["NODE_ENV"];
      else process.env["NODE_ENV"] = previousNodeEnv;
      if (previousSessionSecret === undefined) delete process.env["SESSION_SECRET"];
      else process.env["SESSION_SECRET"] = previousSessionSecret;
    }
  });
});
