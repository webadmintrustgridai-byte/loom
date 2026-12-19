-- Central auth phase 2: extends phase 1 to all four applications.
-- Additive and re-runnable. Run after 202612170001_central_auth_phase1.sql.
-- Creates no candidates and no Auth accounts.

BEGIN;

-- The application's own record ID (for example CAN_2026_001) for a candidate.
ALTER TABLE public.candidate_app_access
  ADD COLUMN IF NOT EXISTS app_record_id text;

CREATE UNIQUE INDEX IF NOT EXISTS candidate_app_access_app_record_uidx
  ON public.candidate_app_access (application_id, app_record_id)
  WHERE app_record_id IS NOT NULL;

ALTER TABLE public.candidate_provisioning_logs
  DROP CONSTRAINT IF EXISTS candidate_provisioning_logs_operation_check;
ALTER TABLE public.candidate_provisioning_logs
  ADD CONSTRAINT candidate_provisioning_logs_operation_check
  CHECK (operation IN ('dry_run', 'invite', 'retry', 'reconcile', 'create'));

-- One table for all four apps: the primary copy of each write, plus its Google Sheets sync state.
CREATE TABLE IF NOT EXISTS public.central_sync_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id text NOT NULL
    CHECK (application_id IN (
      'online_application',
      'video_portal',
      'online_testing',
      'hackathon_submission'
    )),
  record_type text NOT NULL,
  record_key text NOT NULL,
  revision uuid NOT NULL DEFAULT gen_random_uuid(),
  candidate_id uuid REFERENCES public.student_contacts (id) ON DELETE SET NULL,
  actor_auth_user_id uuid REFERENCES auth.users (id) ON DELETE SET NULL,
  payload jsonb NOT NULL,
  payload_path text,
  response jsonb,
  sync_status text NOT NULL DEFAULT 'pending'
    CHECK (sync_status IN ('pending', 'synced', 'rejected')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  next_attempt_at timestamptz NOT NULL DEFAULT now() + interval '5 minutes',
  last_error text,
  synced_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (application_id, record_type, record_key)
);

CREATE INDEX IF NOT EXISTS central_sync_records_pending_idx
  ON public.central_sync_records (application_id, next_attempt_at)
  WHERE sync_status = 'pending';

CREATE INDEX IF NOT EXISTS central_sync_records_candidate_idx
  ON public.central_sync_records (candidate_id, application_id);

-- Closed to browsers. Every read and write goes through a server that has checked the session.
ALTER TABLE public.central_sync_records ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.central_sync_records FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.central_sync_records TO service_role;

CREATE OR REPLACE FUNCTION public.resolve_candidate_app_access(
  p_auth_user_id uuid,
  p_application_id text
)
RETURNS TABLE (
  candidate_id uuid,
  portal_user_id text,
  full_name text,
  email text,
  mobile_number text,
  date_of_birth text,
  app_record_id text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT
    c.id,
    COALESCE(NULLIF(c.legacy_portal_user_id, ''), c.id::text),
    c.full_name::text,
    lower(btrim(c.email)),
    c.mobile_number::text,
    c.date_of_birth::text,
    access.app_record_id
  FROM public.student_contacts AS c
  JOIN auth.users AS au
    ON au.id = p_auth_user_id
    AND lower(btrim(au.email)) = lower(btrim(c.email))
    AND au.email_confirmed_at IS NOT NULL
  JOIN public.candidate_app_access AS access
    ON access.candidate_id = c.id
    AND access.application_id = p_application_id
    AND access.status = 'active'
  WHERE c.auth_user_id = p_auth_user_id
    AND c.account_status = 'active';
$function$;

-- Finds the master candidate for a registration, or adds one when all details are given.
-- It never changes an existing candidate.
CREATE OR REPLACE FUNCTION public.link_central_candidate(
  p_email text,
  p_full_name text DEFAULT NULL,
  p_mobile_number text DEFAULT NULL,
  p_date_of_birth date DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_email text := lower(btrim(p_email));
  v_id uuid;
BEGIN
  IF v_email IS NULL OR v_email = '' THEN
    RETURN NULL;
  END IF;
  SELECT c.id INTO v_id FROM public.student_contacts AS c WHERE lower(btrim(c.email)) = v_email;
  IF v_id IS NOT NULL
    OR NULLIF(btrim(p_full_name), '') IS NULL
    OR NULLIF(btrim(p_mobile_number), '') IS NULL
    OR p_date_of_birth IS NULL
  THEN
    RETURN v_id;
  END IF;
  INSERT INTO public.student_contacts (id, full_name, email, mobile_number, date_of_birth)
  VALUES (gen_random_uuid(), btrim(p_full_name), v_email, btrim(p_mobile_number), p_date_of_birth)
  ON CONFLICT DO NOTHING
  RETURNING id INTO v_id;
  IF v_id IS NULL THEN
    SELECT c.id INTO v_id FROM public.student_contacts AS c WHERE lower(btrim(c.email)) = v_email;
  END IF;
  RETURN v_id;
END;
$function$;

-- Hands out due retries once each, even when two retry runs overlap.
CREATE OR REPLACE FUNCTION public.claim_central_sync_records(
  p_application_id text,
  p_limit integer DEFAULT 10
)
RETURNS SETOF public.central_sync_records
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $function$
  UPDATE public.central_sync_records AS r
  SET attempts = r.attempts + 1,
      next_attempt_at = now() + least(
        interval '6 hours',
        interval '5 minutes' * power(2, least(r.attempts, 8))
      )
  WHERE r.id IN (
    SELECT due.id
    FROM public.central_sync_records AS due
    WHERE due.application_id = p_application_id
      AND due.sync_status = 'pending'
      AND due.next_attempt_at <= now()
      AND due.attempts < 30
    ORDER BY due.created_at
    LIMIT greatest(1, least(p_limit, 50))
    FOR UPDATE SKIP LOCKED
  )
  RETURNING r.*;
$function$;

REVOKE ALL ON FUNCTION public.resolve_candidate_app_access(uuid, text)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.link_central_candidate(text, text, text, date)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.claim_central_sync_records(text, integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.resolve_candidate_app_access(uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.link_central_candidate(text, text, text, date) TO service_role;
GRANT EXECUTE ON FUNCTION public.claim_central_sync_records(text, integer) TO service_role;

-- Private bucket for submissions too large for a Vercel request body (4.5 MB).
DO $do$
BEGIN
  IF to_regclass('storage.buckets') IS NOT NULL THEN
    INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    VALUES ('central-payloads', 'central-payloads', false, 41943040, ARRAY['application/json'])
    ON CONFLICT (id) DO NOTHING;
  END IF;
END
$do$;

COMMIT;
