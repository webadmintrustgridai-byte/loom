// @vitest-environment node
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Runs the app against a real (embedded) Postgres. `startInstance` loads a fresh copy of every
 * server module with an empty local cache, which is what a new serverless instance looks like.
 */

const PORT = 54_329;
const DATABASE_URL = `postgres://postgres:postgres@127.0.0.1:${PORT}/postgres`;
let database: PGlite;
let server: PGLiteSocketServer;
const instances: Array<{ stop: () => Promise<void> }> = [];

const FILE_VARIABLES = [
  "DATABASE_FILE",
  "SUBMISSIONS_DATABASE_FILE",
  "USERS_DATABASE_FILE",
  "NOTIFICATIONS_DATABASE_FILE",
  "AUDIT_LOGS_DATABASE_FILE",
  "DAILY_REPORTS_DATABASE_FILE",
  "ENTERPRISE_DATABASE_FILE",
  "CMS_ENTITIES_DB_FILE",
  "AVATARS_DATABASE_FILE",
  "ANALYTICS_REPORTS_FILE",
];

async function startInstance() {
  vi.resetModules();
  const pid = Math.floor(Math.random() * 1e9);
  // Each instance keeps its cache in a directory named after its process.
  const persistence = await import("@/server/json-persistence");
  const base = persistence.getDataDir();
  const dir = `${base}-${pid}`;
  const files = Object.fromEntries(
    FILE_VARIABLES.map((name) => [name, `${dir}/${name.toLowerCase()}.json`]),
  );
  const { handleApiRequest } = await import("@/server/api");
  const store = await import("@/server/durable-store");
  const { createSessionToken } = await import("@/server/auth");
  const users = await import("@/server/users");
  const helpers = await import("./helpers");

  const selectFiles = () => Object.assign(process.env, files);
  const request = async (
    method: string,
    path: string,
    options: { body?: unknown; userId?: string } = {},
  ) => {
    selectFiles();
    const isForm = options.body instanceof FormData;
    const response = await handleApiRequest(
      new Request(`http://localhost${path}`, {
        method,
        headers: {
          origin: "http://localhost",
          ...(options.body && !isForm ? { "content-type": "application/json" } : {}),
          ...(options.userId
            ? { authorization: `Bearer ${createSessionToken(options.userId, "x", "student")}` }
            : {}),
        },
        ...(options.body
          ? { body: isForm ? (options.body as FormData) : JSON.stringify(options.body) }
          : {}),
      }),
    );
    return {
      status: response.status,
      body: (await response.json()) as Record<string, unknown> & { error?: string },
    };
  };
  const instance = {
    request,
    store,
    users,
    helpers,
    selectFiles,
    stop: store.resetDurableStoreForTests,
  };
  instances.push(instance);
  return instance;
}

const account = (n: number) => ({
  name: "Durable Student",
  email: `durable${n}@example.edu`,
  phone: `+91 95555 0000${n}`,
  password: "CorrectHorse1",
  confirmPassword: "CorrectHorse1",
});

beforeAll(async () => {
  database = await PGlite.create();
  server = new PGLiteSocketServer({
    db: database,
    port: PORT,
    host: "127.0.0.1",
    maxConnections: 20,
  });
  await server.start();
  process.env["DATABASE_URL"] = DATABASE_URL;
}, 60_000);

afterAll(async () => {
  await Promise.all(instances.map((instance) => instance.stop()));
  delete process.env["DATABASE_URL"];
  await server.stop();
  await database.close();
});

beforeEach(() => {
  for (const name of FILE_VARIABLES) delete process.env[name];
});

describe("Postgres persistence", () => {
  it("keeps accounts after the instance that created them is gone", async () => {
    const first = await startInstance();
    const created = await first.request("POST", "/api/student/auth/register", { body: account(1) });
    expect(created.status, JSON.stringify(created.body)).toBe(201);

    const second = await startInstance();
    const login = await second.request("POST", "/api/student/auth/login", {
      body: { email: account(1).email, password: account(1).password },
    });
    expect(login.status).toBe(200);
  });

  it("hides its tables from every other database role", async () => {
    const instance = await startInstance();
    await instance.request("POST", "/api/student/auth/register", { body: account(9) });
    await database.exec(
      "CREATE ROLE web_visitor; GRANT SELECT ON ALL TABLES IN SCHEMA public TO web_visitor;",
    );
    const count = async (table: string) =>
      (await database.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${table}`)).rows[0]?.n;
    expect(await count("app_records")).toBeGreaterThan(0);
    await database.exec("SET ROLE web_visitor");
    try {
      expect(await count("app_records")).toBe(0);
      expect(await count("app_rate_limits")).toBe(0);
    } finally {
      await database.exec("RESET ROLE");
    }
  });

  it("shares changes between instances that are running at the same time", async () => {
    const [a, b] = [await startInstance(), await startInstance()];
    const created = await a.request("POST", "/api/student/auth/register", { body: account(2) });
    const userId = (created.body["user"] as { id: string }).id;
    const renamed = await b.request("PATCH", "/api/student/profile", {
      userId,
      body: { name: "Renamed Elsewhere" },
    });
    expect(renamed.status).toBe(200);
    const me = await a.request("PATCH", "/api/student/profile", {
      userId,
      body: { bio: "hello" },
    });
    expect((me.body["user"] as { name: string }).name).toBe("Renamed Elsewhere");
  });

  it("lets the database decide when two instances register the same email", async () => {
    const [a, b] = [await startInstance(), await startInstance()];
    const outcome = await b.store
      .withDurableState("/api/student/auth/register", async () => {
        // Instance B has already checked that the address is free when instance A saves it.
        const created = await a.request("POST", "/api/student/auth/register", { body: account(3) });
        expect(created.status).toBe(201);
        b.selectFiles();
        expect(b.users.findUserByEmail(account(3).email)).toBeNull();
        b.users.createRegisteredUser({
          ...account(3),
          phone: "+91 94444 33333",
          organization: "x",
          designation: "x",
          role: "student",
        });
      })
      .then(
        () => "saved twice",
        (error: { constraint?: string }) => error.constraint,
      );
    expect(outcome).toBe("app_users_email_key");
    const { rows } = await database.query<{ count: number }>(
      "SELECT count(*)::int AS count FROM app_records WHERE collection = 'users' AND data->>'email' = $1",
      [account(3).email],
    );
    expect(rows[0]?.count).toBe(1);
    // The losing instance drops its copy and continues with the account that was saved.
    b.selectFiles();
    expect(b.users.findUserByEmail(account(3).email)?.phone).toBe(account(3).phone);
  });

  it("enforces one submission per topic in the database itself", async () => {
    const insert = (id: string) =>
      database.query(
        "INSERT INTO app_records (collection, id, data, rev) VALUES ('submissions', $1, $2, nextval('app_records_rev'))",
        [id, JSON.stringify({ studentId: "s-1", assignmentId: "assignment-1" })],
      );
    await insert("sub-a");
    await expect(insert("sub-b")).rejects.toThrow(/app_submission_topic_key/);
    await database.query("DELETE FROM app_records WHERE id = 'sub-a'");
  });

  it("rejects a review based on an outdated copy of the submission", async () => {
    const instance = await startInstance();
    const created = await instance.request("POST", "/api/student/auth/register", {
      body: account(4),
    });
    const userId = (created.body["user"] as { id: string }).id;
    const form = new FormData();
    form.append(
      "file",
      instance.helpers.videoFile(instance.helpers.buildMp4(150), "a.mp4", "video/mp4"),
    );
    form.append("assignmentId", "assignment-2");
    form.append("consent", "true");
    form.append("autoTranscribe", "false");
    const submitted = await instance.request("POST", "/api/student/submissions", {
      userId,
      body: form,
    });
    expect(submitted.status, JSON.stringify(submitted.body)).toBe(201);

    const store = await import("@/server/durable-store");
    const submissions = await import("@/server/submissions");
    const { submissionId } = submitted.body["submission"] as { submissionId: string };
    const reviewer = { id: "rev-1", name: "Reviewer", email: "rev@example.edu", role: "reviewer" };
    const outcome = await store
      .withDurableState("/api/admin/submissions", async () => {
        // Another instance saves a newer version while this review is being prepared.
        await database.query(
          "UPDATE app_records SET rev = nextval('app_records_rev') WHERE id = $1",
          [submissionId],
        );
        submissions.applyReviewAction(submissionId, reviewer, { action: "approve" });
      })
      .then(
        () => "saved",
        (error: Error) => error.name,
      );
    expect(outcome).toBe("DurableConflictError");
    const after = await store.withDurableState("/api/admin/submissions", async () =>
      submissions.getSubmissionById(submissionId),
    );
    expect(after?.reviewStatus).not.toBe("Approved");
  });

  it("shares sign-in limits between instances", async () => {
    const [a, b] = [await startInstance(), await startInstance()];
    await a.request("POST", "/api/student/auth/register", { body: account(5) });
    const guess = (instance: typeof a, i: number) =>
      instance.request("POST", "/api/student/auth/login", {
        body: { email: account(5).email, password: `wrong-guess-${i}` },
      });
    const statuses: number[] = [];
    for (let i = 0; i < 12; i++) statuses.push((await guess(i % 2 ? a : b, i)).status);
    expect(statuses.filter((status) => status === 401)).toHaveLength(10);
    expect(statuses.at(-1)).toBe(429);
  });

  it("removes deleted records everywhere", async () => {
    const [a, b] = [await startInstance(), await startInstance()];
    const created = await a.request("POST", "/api/student/auth/register", { body: account(6) });
    const userId = (created.body["user"] as { id: string }).id;
    expect((await b.request("GET", "/api/student/submissions", { userId })).status).toBe(200);
    const removed = await a.request("DELETE", `/api/admin/users/${userId}`, { userId: "u-1" });
    expect(removed.status, JSON.stringify(removed.body)).toBe(200);
    expect((await b.request("GET", "/api/student/submissions", { userId })).status).toBe(401);
    // The address is free again after the account is gone.
    const again = await b.request("POST", "/api/student/auth/register", { body: account(6) });
    expect(again.status, JSON.stringify(again.body)).toBe(201);
  });

  it("answers 503 and keeps running while the database is unreachable", async () => {
    const instance = await startInstance();
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    process.env["DATABASE_URL"] = "postgres://postgres:postgres@127.0.0.1:1/postgres";
    const down = await instance.request("POST", "/api/student/auth/register", { body: account(7) });
    expect(down.status).toBe(503);
    expect(JSON.stringify(down.body)).not.toMatch(/ECONNREFUSED|127\.0\.0\.1/);
    process.env["DATABASE_URL"] = DATABASE_URL;
    log.mockRestore();
    const up = await instance.request("POST", "/api/student/auth/register", { body: account(7) });
    expect(up.status, JSON.stringify(up.body)).toBe(201);
  });
});
