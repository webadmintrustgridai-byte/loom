// @vitest-environment node
import fs from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { describe, expect, it } from "vitest";

const migration = fs.readFileSync(
  new URL("../../supabase/migrations/202612170001_central_auth_phase1.sql", import.meta.url),
  "utf8",
);

describe("central authentication migration", () => {
  it("preserves candidate rows and defaults all new access to closed", async () => {
    const db = new PGlite();
    try {
      await db.exec(`
        CREATE SCHEMA auth;
        CREATE TABLE auth.users (
          id uuid PRIMARY KEY,
          email text,
          email_confirmed_at timestamptz
        );
        CREATE ROLE anon;
        CREATE ROLE authenticated;
        CREATE ROLE service_role;
        CREATE TABLE public.student_contacts (
          id uuid PRIMARY KEY,
          full_name text NOT NULL,
          email text NOT NULL UNIQUE,
          mobile_number text NOT NULL,
          date_of_birth date NOT NULL,
          created_at timestamptz NOT NULL DEFAULT now(),
          updated_at timestamptz NOT NULL DEFAULT now()
        );
        INSERT INTO public.student_contacts
          (id, full_name, email, mobile_number, date_of_birth)
        VALUES
          ('11111111-1111-4111-8111-111111111111', 'Test Candidate',
           'test@example.com', '9876543210', '2000-01-01');
      `);

      await db.exec(migration);
      await db.exec(migration);

      const candidates = await db.query(
        "SELECT id, auth_user_id, account_status FROM public.student_contacts",
      );
      const permissions = await db.query<{ count: number }>(
        "SELECT count(*)::int AS count FROM public.candidate_app_access",
      );
      const rls = await db.query<{ relrowsecurity: boolean }>(`
        SELECT relrowsecurity
        FROM pg_class
        WHERE oid IN (
          'public.student_contacts'::regclass,
          'public.candidate_app_access'::regclass,
          'public.platform_user_roles'::regclass,
          'public.candidate_provisioning_logs'::regclass,
          'public.central_audit_logs'::regclass
        )
      `);
      const browserPrivileges = await db.query(`
        SELECT
          has_table_privilege('anon', 'public.student_contacts', 'SELECT') AS anon_can_read,
          has_table_privilege('authenticated', 'public.student_contacts', 'SELECT') AS user_can_read
      `);

      expect(candidates.rows).toEqual([
        {
          id: "11111111-1111-4111-8111-111111111111",
          auth_user_id: null,
          account_status: "pending",
        },
      ]);
      expect(permissions.rows[0]?.["count"]).toBe(0);
      expect(rls.rows).toHaveLength(5);
      expect(rls.rows.every((row) => row["relrowsecurity"] === true)).toBe(true);
      expect(browserPrivileges.rows[0]).toEqual({
        anon_can_read: false,
        user_can_read: false,
      });
    } finally {
      await db.close();
    }
  }, 15_000);

  it("only resolves confirmed candidates with active account and Loom permission", async () => {
    const db = new PGlite();
    try {
      await db.exec(`
        CREATE SCHEMA auth;
        CREATE TABLE auth.users (
          id uuid PRIMARY KEY,
          email text,
          email_confirmed_at timestamptz
        );
        CREATE ROLE anon;
        CREATE ROLE authenticated;
        CREATE ROLE service_role;
        CREATE TABLE public.student_contacts (
          id uuid PRIMARY KEY,
          full_name text NOT NULL,
          email text NOT NULL UNIQUE,
          mobile_number text NOT NULL,
          date_of_birth date NOT NULL,
          created_at timestamptz NOT NULL DEFAULT now(),
          updated_at timestamptz NOT NULL DEFAULT now()
        );
        INSERT INTO public.student_contacts
          (id, full_name, email, mobile_number, date_of_birth)
        VALUES
          ('11111111-1111-4111-8111-111111111111', 'Test Candidate',
           'test@example.com', '9876543210', '2000-01-01');
      `);
      await db.exec(migration);
      await db.exec(`
        INSERT INTO auth.users (id, email, email_confirmed_at)
        VALUES ('22222222-2222-4222-8222-222222222222', 'TEST@example.com', now());
        UPDATE public.student_contacts
        SET auth_user_id = '22222222-2222-4222-8222-222222222222',
            account_status = 'active'
        WHERE id = '11111111-1111-4111-8111-111111111111';
        INSERT INTO public.candidate_app_access (candidate_id, application_id, status)
        VALUES ('11111111-1111-4111-8111-111111111111', 'video_portal', 'active');
      `);

      const active = await db.query(`
        SELECT candidate_id, portal_user_id, email
        FROM public.resolve_candidate_video_portal_access(
          '22222222-2222-4222-8222-222222222222'
        )
      `);
      await db.exec(`
        UPDATE public.candidate_app_access SET status = 'suspended'
        WHERE candidate_id = '11111111-1111-4111-8111-111111111111'
          AND application_id = 'video_portal';
      `);
      const suspended = await db.query(`
        SELECT candidate_id
        FROM public.resolve_candidate_video_portal_access(
          '22222222-2222-4222-8222-222222222222'
        )
      `);

      expect(active.rows).toEqual([
        {
          candidate_id: "11111111-1111-4111-8111-111111111111",
          portal_user_id: "11111111-1111-4111-8111-111111111111",
          email: "test@example.com",
        },
      ]);
      expect(suspended.rows).toEqual([]);
    } finally {
      await db.close();
    }
  }, 15_000);
});
