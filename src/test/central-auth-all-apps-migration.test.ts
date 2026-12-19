// @vitest-environment node
import fs from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const read = (name: string) =>
  fs.readFileSync(new URL(`../../supabase/migrations/${name}`, import.meta.url), "utf8");

const candidateId = "11111111-1111-4111-8111-111111111111";
const authUserId = "22222222-2222-4222-8222-222222222222";
let db: PGlite;

beforeAll(async () => {
  db = new PGlite();
  await db.exec(`
    CREATE SCHEMA auth;
    CREATE TABLE auth.users (id uuid PRIMARY KEY, email text, email_confirmed_at timestamptz);
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE TABLE public.student_contacts (
      id uuid PRIMARY KEY, full_name text NOT NULL, email text NOT NULL UNIQUE,
      mobile_number text NOT NULL, date_of_birth date NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
    );
    INSERT INTO public.student_contacts (id, full_name, email, mobile_number, date_of_birth)
    VALUES ('${candidateId}', 'Test Candidate', 'test@example.com', '9876543210', '2000-01-31');
  `);
  await db.exec(read("202612170001_central_auth_phase1.sql"));
  const phase2 = read("202612170002_central_auth_all_apps.sql");
  await db.exec(phase2);
  await db.exec(phase2);
}, 30_000);

afterAll(() => db.close());

describe("central authentication for all applications", () => {
  it("opens an application only for a confirmed, active candidate with access to it", async () => {
    const resolve = async (application: string) =>
      (
        await db.query<Record<string, unknown>>(
          "SELECT * FROM public.resolve_candidate_app_access($1, $2)",
          [authUserId, application],
        )
      ).rows;

    await db.exec(`
      INSERT INTO auth.users VALUES ('${authUserId}', 'TEST@example.com', NULL);
      UPDATE public.student_contacts SET auth_user_id = '${authUserId}', account_status = 'active';
      INSERT INTO public.candidate_app_access (candidate_id, application_id, status, app_record_id)
      VALUES ('${candidateId}', 'online_testing', 'active', 'CAN_2026_001');
    `);
    expect(await resolve("online_testing")).toHaveLength(0);

    await db.exec("UPDATE auth.users SET email_confirmed_at = now()");
    expect(await resolve("online_testing")).toEqual([
      expect.objectContaining({
        candidate_id: candidateId,
        date_of_birth: "2000-01-31",
        app_record_id: "CAN_2026_001",
      }),
    ]);
    expect(await resolve("hackathon_submission")).toHaveLength(0);
  });

  it("links a registration to the existing candidate and adds only complete new ones", async () => {
    const link = async (...args: unknown[]) =>
      (
        await db.query<{ id: string | null }>(
          "SELECT public.link_central_candidate($1, $2, $3, $4) AS id",
          args,
        )
      ).rows[0]?.id;

    expect(await link(" TEST@example.com ", "Other Name", "9000000000", "1999-01-01")).toBe(
      candidateId,
    );
    const { rows } = await db.query("SELECT full_name FROM public.student_contacts");
    expect(rows).toEqual([{ full_name: "Test Candidate" }]);

    expect(await link("new@example.com", "New Person", null, null)).toBeNull();
    const added = await link("new@example.com", "New Person", "9123456780", "2001-02-03");
    expect(added).toEqual(expect.any(String));
    expect(await link("NEW@example.com", null, null, null)).toBe(added);
  });

  it("hands out each due sheet record once and backs off", async () => {
    await db.exec(`
      INSERT INTO public.central_sync_records
        (application_id, record_type, record_key, payload, next_attempt_at)
      VALUES
        ('online_testing', 'submitAssessment', 'due', '{}', now() - interval '1 minute'),
        ('online_testing', 'submitAssessment', 'later', '{}', now() + interval '1 hour'),
        ('hackathon_submission', 'submission', 'other-app', '{}', now() - interval '1 minute');
    `);
    const claim = () =>
      db.query<{ record_key: string }>(
        "SELECT record_key FROM public.claim_central_sync_records('online_testing', 10)",
      );
    expect((await claim()).rows).toEqual([{ record_key: "due" }]);
    expect((await claim()).rows).toEqual([]);
  });

  it("keeps browsers away from the sync records and functions", async () => {
    const { rows } = await db.query(`
      SELECT
        has_table_privilege('anon', 'public.central_sync_records', 'SELECT') AS anon_read,
        has_table_privilege('authenticated', 'public.central_sync_records', 'INSERT') AS user_write,
        has_function_privilege('authenticated',
          'public.resolve_candidate_app_access(uuid, text)', 'EXECUTE') AS user_resolve,
        has_function_privilege('anon',
          'public.link_central_candidate(text, text, text, date)', 'EXECUTE') AS anon_link,
        (SELECT relrowsecurity FROM pg_class
          WHERE oid = 'public.central_sync_records'::regclass) AS rls
    `);
    expect(rows).toEqual([
      { anon_read: false, user_write: false, user_resolve: false, anon_link: false, rls: true },
    ]);
  });
});
