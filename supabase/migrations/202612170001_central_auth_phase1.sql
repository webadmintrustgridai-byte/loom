-- Central Auth Phase 1.
-- Additive only: candidate rows and their existing UUIDs are preserved.
-- No candidates or Auth accounts are provisioned by this migration.

BEGIN;

ALTER TABLE public.student_contacts
  ADD COLUMN IF NOT EXISTS auth_user_id uuid REFERENCES auth.users (id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS legacy_portal_user_id text,
  ADD COLUMN IF NOT EXISTS account_status text NOT NULL DEFAULT 'pending'
    CHECK (account_status IN ('pending', 'active', 'suspended', 'revoked')),
  ADD COLUMN IF NOT EXISTS provisioning_status text NOT NULL DEFAULT 'not_started'
    CHECK (provisioning_status IN ('not_started', 'dry_run', 'invitation_sent', 'active', 'failed', 'needs_review')),
  ADD COLUMN IF NOT EXISTS provisioning_attempts integer NOT NULL DEFAULT 0
    CHECK (provisioning_attempts >= 0),
  ADD COLUMN IF NOT EXISTS last_provisioning_error_code text,
  ADD COLUMN IF NOT EXISTS invitation_sent_at timestamptz,
  ADD COLUMN IF NOT EXISTS invitation_expires_at timestamptz;

CREATE UNIQUE INDEX IF NOT EXISTS student_contacts_auth_user_id_uidx
  ON public.student_contacts (auth_user_id)
  WHERE auth_user_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS student_contacts_legacy_portal_user_id_uidx
  ON public.student_contacts (legacy_portal_user_id)
  WHERE legacy_portal_user_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS student_contacts_normalized_email_uidx
  ON public.student_contacts (lower(btrim(email)));

CREATE TABLE IF NOT EXISTS public.candidate_app_access (
  candidate_id uuid NOT NULL REFERENCES public.student_contacts (id) ON DELETE CASCADE,
  application_id text NOT NULL
    CHECK (application_id IN (
      'online_application',
      'video_portal',
      'online_testing',
      'hackathon_submission'
    )),
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'active', 'suspended', 'revoked')),
  approved_by uuid REFERENCES auth.users (id) ON DELETE SET NULL,
  approved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (candidate_id, application_id)
);

CREATE TABLE IF NOT EXISTS public.platform_user_roles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  auth_user_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('super_admin', 'reviewer')),
  is_active boolean NOT NULL DEFAULT true,
  granted_by uuid REFERENCES auth.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (auth_user_id, role)
);

CREATE UNIQUE INDEX IF NOT EXISTS platform_user_roles_one_active_super_admin_uidx
  ON public.platform_user_roles (role)
  WHERE role = 'super_admin' AND is_active;

CREATE TABLE IF NOT EXISTS public.candidate_provisioning_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  candidate_id uuid NOT NULL REFERENCES public.student_contacts (id) ON DELETE CASCADE,
  auth_user_id uuid REFERENCES auth.users (id) ON DELETE SET NULL,
  operation text NOT NULL
    CHECK (operation IN ('dry_run', 'invite', 'retry', 'reconcile')),
  outcome text NOT NULL
    CHECK (outcome IN ('ready', 'invited', 'linked', 'failed', 'needs_review')),
  error_code text,
  initiated_by uuid REFERENCES auth.users (id) ON DELETE SET NULL,
  idempotency_key text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS candidate_provisioning_logs_candidate_created_idx
  ON public.candidate_provisioning_logs (candidate_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.central_audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_auth_user_id uuid REFERENCES auth.users (id) ON DELETE SET NULL,
  action text NOT NULL,
  result text NOT NULL CHECK (result IN ('success', 'failure', 'denied')),
  entity_type text NOT NULL,
  entity_id text,
  error_code text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS central_audit_logs_created_idx
  ON public.central_audit_logs (created_at DESC);

CREATE INDEX IF NOT EXISTS central_audit_logs_actor_created_idx
  ON public.central_audit_logs (actor_auth_user_id, created_at DESC);

ALTER TABLE public.student_contacts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.candidate_app_access ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_user_roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.candidate_provisioning_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.central_audit_logs ENABLE ROW LEVEL SECURITY;

-- No browser role can read or mutate candidate PII, roles, permissions, or logs.
REVOKE ALL ON TABLE public.student_contacts FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.candidate_app_access FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.platform_user_roles FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.candidate_provisioning_logs FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.central_audit_logs FROM PUBLIC, anon, authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.student_contacts TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.candidate_app_access TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.platform_user_roles TO service_role;
GRANT SELECT, INSERT, UPDATE ON TABLE public.candidate_provisioning_logs TO service_role;
GRANT SELECT, INSERT ON TABLE public.central_audit_logs TO service_role;

CREATE OR REPLACE FUNCTION public.resolve_candidate_video_portal_access(p_auth_user_id uuid)
RETURNS TABLE (
  candidate_id uuid,
  portal_user_id text,
  full_name text,
  email text,
  mobile_number text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT
    c.id,
    COALESCE(NULLIF(c.legacy_portal_user_id, ''), c.id::text),
    c.full_name,
    lower(btrim(c.email)),
    c.mobile_number
  FROM public.student_contacts AS c
  JOIN auth.users AS au
    ON au.id = p_auth_user_id
    AND lower(btrim(au.email)) = lower(btrim(c.email))
    AND au.email_confirmed_at IS NOT NULL
  JOIN public.candidate_app_access AS access
    ON access.candidate_id = c.id
    AND access.application_id = 'video_portal'
    AND access.status = 'active'
  WHERE c.auth_user_id = p_auth_user_id
    AND c.account_status = 'active';
$function$;

CREATE OR REPLACE FUNCTION public.has_active_platform_role(
  p_auth_user_id uuid,
  p_role text
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM public.platform_user_roles AS roles
    JOIN auth.users AS au ON au.id = roles.auth_user_id
    WHERE roles.auth_user_id = p_auth_user_id
      AND roles.role = p_role
      AND roles.is_active
      AND au.email_confirmed_at IS NOT NULL
  );
$function$;

CREATE OR REPLACE FUNCTION public.resolve_active_platform_role(p_auth_user_id uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT roles.role
  FROM public.platform_user_roles AS roles
  JOIN auth.users AS au ON au.id = roles.auth_user_id
  WHERE roles.auth_user_id = p_auth_user_id
    AND roles.is_active
    AND au.email_confirmed_at IS NOT NULL
  ORDER BY CASE roles.role WHEN 'super_admin' THEN 0 ELSE 1 END
  LIMIT 1;
$function$;

CREATE OR REPLACE FUNCTION public.central_auth_dashboard_stats()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT jsonb_build_object(
    'totalCandidates', (SELECT count(*) FROM public.student_contacts),
    'accountsProvisioned', (
      SELECT count(*) FROM public.student_contacts WHERE auth_user_id IS NOT NULL
    ),
    'pendingActivation', (
      SELECT count(*) FROM public.student_contacts
      WHERE auth_user_id IS NOT NULL AND account_status = 'pending'
    ),
    'activeCandidates', (
      SELECT count(*) FROM public.student_contacts WHERE account_status = 'active'
    ),
    'suspendedCandidates', (
      SELECT count(*) FROM public.student_contacts WHERE account_status = 'suspended'
    ),
    'failedProvisioning', (
      SELECT count(*) FROM public.student_contacts WHERE provisioning_status = 'failed'
    ),
    'needsManualReview', (
      SELECT count(*) FROM public.student_contacts WHERE provisioning_status = 'needs_review'
    ),
    'videoAccess', jsonb_build_object(
      'pending', (
        SELECT count(*) FROM public.candidate_app_access
        WHERE application_id = 'video_portal' AND status = 'pending'
      ),
      'approved', (
        SELECT count(*) FROM public.candidate_app_access
        WHERE application_id = 'video_portal' AND status = 'approved'
      ),
      'active', (
        SELECT count(*) FROM public.candidate_app_access
        WHERE application_id = 'video_portal' AND status = 'active'
      ),
      'suspended', (
        SELECT count(*) FROM public.candidate_app_access
        WHERE application_id = 'video_portal' AND status = 'suspended'
      ),
      'revoked', (
        SELECT count(*) FROM public.candidate_app_access
        WHERE application_id = 'video_portal' AND status = 'revoked'
      )
    )
  );
$function$;

REVOKE ALL ON FUNCTION public.resolve_candidate_video_portal_access(uuid)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.has_active_platform_role(uuid, text)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.resolve_active_platform_role(uuid)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.central_auth_dashboard_stats()
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.resolve_candidate_video_portal_access(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.has_active_platform_role(uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.resolve_active_platform_role(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.central_auth_dashboard_stats() TO service_role;

COMMIT;
