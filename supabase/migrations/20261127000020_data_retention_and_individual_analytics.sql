-- ============================================================================
-- YSA Attendance Management System (YSA AMS)
-- Stake: Abeokuta Nigeria Obantoko Stake
-- Module: Automatic Data Retention (Dry-Run Only) & Individual Participation Analytics
-- Migration: 20261127000020_data_retention_and_individual_analytics.sql
-- ============================================================================
-- Purpose:
--   PART A — Data Retention Governance (Directive 4: Automatic Deletion DISABLED):
--     1. Defines public.retention_policies with 45-day operational attendance audit
--        and 15-month attendance record/visitor tiers. All automatic deletion flags
--        are seeded and guarded DISABLED (is_execution_enabled = FALSE, dry_run_only = TRUE).
--     2. Creates public.retention_job_runs and public.attendance_retention_aggregates
--        locked via strict system_admin RLS.
--     3. Implements rpc_run_data_retention_dry_run executing zero deletes, computing
--        Africa/Lagos cutoffs, counting eligible vs strictly preserved records
--        (preserving audit_logs, approved monthly reports, report history, and applied
--        consent/admin-override corrections), and logging idempotently.
--     4. Implements rpc_execute_data_retention strictly blocked unless live deletion
--        is explicitly enabled in governance policy.
--   PART B — Individual Participation Analytics Foundation:
--     1. Partial performance indexes for active non-voided attendance queries.
--     2. public.can_access_individual_analytics(UUID) strictly enforcing authorized roles:
--        system_admin, stake_presidency, stake_clerk, authorized ysa_leader
--        (fail closed if unassigned), and ward-assigned bishop.
--        Excludes branch_president, ward_clerk, branch_clerk, and unassigned accounts.
--     3. public.rpc_get_individual_participation_analytics executing server-side
--        unit isolation and returning scoped analytical datasets.
-- ============================================================================

BEGIN;

-- ============================================================================
-- PART A: DATA RETENTION (DRY-RUN ONLY, EXECUTION STRICTLY DISABLED)
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.retention_policies (
    policy_key TEXT PRIMARY KEY,
    policy_name TEXT NOT NULL,
    description TEXT NOT NULL,
    retention_days INT DEFAULT NULL,
    retention_months INT DEFAULT NULL,
    is_execution_enabled BOOLEAN NOT NULL DEFAULT FALSE,
    dry_run_only BOOLEAN NOT NULL DEFAULT TRUE,
    schedule_cron TEXT NOT NULL DEFAULT '0 1 * * *',
    timezone TEXT NOT NULL DEFAULT 'Africa/Lagos',
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

INSERT INTO public.retention_policies (
    policy_key,
    policy_name,
    description,
    retention_days,
    retention_months,
    is_execution_enabled,
    dry_run_only,
    schedule_cron,
    timezone
)
VALUES
    (
        'operational_attendance_audit',
        'Operational Attendance Requests & OTP Dispatches (45 Days)',
        'Covers expired, cancelled, or unapplied operational adjustment/correction requests and OTP dispatch logs older than 45 Africa/Lagos days. Strictly excludes public.audit_logs and all applied participant-consent or administrator-override evidence.',
        45,
        NULL,
        FALSE,
        TRUE,
        '0 1 * * *',
        'Africa/Lagos'
    ),
    (
        'attendance_records_and_visitors',
        'Historical Raw Attendance & Visitor Records (15 Months After Monthly Archiving)',
        'Covers raw attendance_records and session_visitors older than 15 Africa/Lagos months after monthly unit aggregates are archived. Strictly excludes records referenced by applied consent/override corrections and approved Gathering Place monthly report snapshots.',
        NULL,
        15,
        FALSE,
        TRUE,
        '0 1 * * *',
        'Africa/Lagos'
    )
ON CONFLICT (policy_key) DO UPDATE
SET is_execution_enabled = FALSE,
    dry_run_only = TRUE,
    updated_at = timezone('utc'::text, now());

CREATE TABLE IF NOT EXISTS public.retention_job_runs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    policy_key TEXT NOT NULL DEFAULT 'all_policies',
    run_mode TEXT NOT NULL CHECK (run_mode IN ('dry_run', 'blocked_live_attempt')),
    status TEXT NOT NULL CHECK (status IN ('completed', 'skipped_concurrent_run', 'blocked')),
    trigger_source TEXT NOT NULL DEFAULT 'manual',
    triggered_by UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
    reference_timestamp TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    lagos_cutoff_45d TIMESTAMPTZ NOT NULL,
    lagos_cutoff_15m TIMESTAMPTZ NOT NULL,
    automatic_deletion_enabled BOOLEAN NOT NULL DEFAULT FALSE,
    eligible_counts JSONB NOT NULL DEFAULT '{}'::jsonb,
    preserved_counts JSONB NOT NULL DEFAULT '{}'::jsonb,
    unit_breakdown JSONB NOT NULL DEFAULT '[]'::jsonb,
    error_message TEXT DEFAULT NULL,
    started_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    completed_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

CREATE INDEX IF NOT EXISTS idx_retention_job_runs_started
ON public.retention_job_runs(started_at DESC);

CREATE TABLE IF NOT EXISTS public.attendance_retention_aggregates (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    reporting_year INT NOT NULL,
    reporting_month INT NOT NULL,
    unit_id UUID NOT NULL REFERENCES public.stake_units(id) ON DELETE RESTRICT,
    unit_name TEXT NOT NULL,
    activity_id UUID NOT NULL REFERENCES public.activities(id) ON DELETE RESTRICT,
    activity_title TEXT NOT NULL,
    total_attendance INT NOT NULL DEFAULT 0,
    unique_members INT NOT NULL DEFAULT 0,
    unique_visitors INT NOT NULL DEFAULT 0,
    archived_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    CONSTRAINT uq_retention_aggregate_bucket UNIQUE (reporting_year, reporting_month, unit_id, activity_id)
);

-- Strict System Administrator Only RLS on all retention tables
ALTER TABLE public.retention_policies ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.retention_policies FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS policy_retention_policies_select ON public.retention_policies;
CREATE POLICY policy_retention_policies_select ON public.retention_policies
FOR SELECT TO authenticated
USING (public.is_system_admin(auth.uid()));

DROP POLICY IF EXISTS policy_retention_policies_mutate ON public.retention_policies;
CREATE POLICY policy_retention_policies_mutate ON public.retention_policies
FOR ALL TO authenticated
USING (FALSE)
WITH CHECK (FALSE);

ALTER TABLE public.retention_job_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.retention_job_runs FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS policy_retention_job_runs_select ON public.retention_job_runs;
CREATE POLICY policy_retention_job_runs_select ON public.retention_job_runs
FOR SELECT TO authenticated
USING (public.is_system_admin(auth.uid()));

DROP POLICY IF EXISTS policy_retention_job_runs_mutate ON public.retention_job_runs;
CREATE POLICY policy_retention_job_runs_mutate ON public.retention_job_runs
FOR ALL TO authenticated
USING (FALSE)
WITH CHECK (FALSE);

ALTER TABLE public.attendance_retention_aggregates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.attendance_retention_aggregates FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS policy_retention_aggregates_select ON public.attendance_retention_aggregates;
CREATE POLICY policy_retention_aggregates_select ON public.attendance_retention_aggregates
FOR SELECT TO authenticated
USING (public.is_system_admin(auth.uid()));

DROP POLICY IF EXISTS policy_retention_aggregates_mutate ON public.attendance_retention_aggregates;
CREATE POLICY policy_retention_aggregates_mutate ON public.attendance_retention_aggregates
FOR ALL TO authenticated
USING (FALSE)
WITH CHECK (FALSE);

-- Idempotent Dry-Run Impact Analysis RPC (ZERO DELETES)
CREATE OR REPLACE FUNCTION public.rpc_run_data_retention_dry_run(
    p_trigger_source TEXT DEFAULT 'manual',
    p_reference_time TIMESTAMPTZ DEFAULT timezone('utc'::text, now())
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_caller_id UUID := auth.uid();
    v_started_at TIMESTAMPTZ := timezone('utc'::text, now());
    v_completed_at TIMESTAMPTZ;
    v_lagos_today DATE;
    v_cutoff_45d TIMESTAMPTZ;
    v_cutoff_15m_date DATE;
    v_cutoff_15m TIMESTAMPTZ;
    v_run_id UUID;
    v_lock_acquired BOOLEAN;
    v_any_live_enabled BOOLEAN := FALSE;

    -- Eligible counts (projected only; no deletes performed)
    v_eligible_corrections_45d INT := 0;
    v_eligible_dispatches_45d INT := 0;
    v_eligible_adjustments_45d INT := 0;
    v_eligible_attendance_15m INT := 0;
    v_eligible_visitors_15m INT := 0;
    v_eligible_agg_buckets INT := 0;

    -- Strictly preserved counts
    v_preserved_audit_logs INT := 0;
    v_preserved_approved_reports INT := 0;
    v_preserved_approved_items INT := 0;
    v_preserved_report_history INT := 0;
    v_preserved_applied_consent INT := 0;
    v_preserved_applied_override INT := 0;
    v_preserved_members INT := 0;

    v_eligible_json JSONB;
    v_preserved_json JSONB;
    v_unit_breakdown JSONB := '[]'::jsonb;
BEGIN
    IF auth.role() <> 'service_role' AND (v_caller_id IS NULL OR NOT public.is_system_admin(v_caller_id)) THEN
        RAISE EXCEPTION 'Permission denied. Only System Administrators or scheduled system service jobs may execute data retention dry-run checks.';
    END IF;

    -- Acquire transaction-level advisory lock for concurrency idempotency
    SELECT pg_try_advisory_xact_lock(91402026) INTO v_lock_acquired;
    IF NOT COALESCE(v_lock_acquired, FALSE) THEN
        RETURN jsonb_build_object(
            'status', 'skipped_concurrent_run',
            'runMode', 'dry_run',
            'automaticDeletionEnabled', FALSE
        );
    END IF;

    SELECT EXISTS (
        SELECT 1 FROM public.retention_policies
        WHERE is_execution_enabled = TRUE AND dry_run_only = FALSE
    ) INTO v_any_live_enabled;

    v_lagos_today := (p_reference_time AT TIME ZONE 'Africa/Lagos')::date;
    v_cutoff_45d := ((v_lagos_today - INTERVAL '45 days')::timestamp AT TIME ZONE 'Africa/Lagos');
    v_cutoff_15m_date := (v_lagos_today - INTERVAL '15 months')::date;
    v_cutoff_15m := (v_cutoff_15m_date::timestamp AT TIME ZONE 'Africa/Lagos');

    -- 1. Count eligible 45-day operational attendance items (strictly excluding applied consent/override & audit_logs)
    SELECT COUNT(*) INTO v_eligible_corrections_45d
    FROM public.attendance_corrections c
    WHERE c.status IN ('pending_consent', 'expired', 'cancelled', 'rejected')
      AND c.is_admin_override = FALSE
      AND c.created_at < v_cutoff_45d;

    SELECT COUNT(*) INTO v_eligible_dispatches_45d
    FROM public.consent_verification_dispatches d
    JOIN public.attendance_corrections c ON c.id = d.correction_id
    WHERE d.dispatched_at < v_cutoff_45d
      AND c.status NOT IN ('applied', 'applied_admin_override');

    SELECT COUNT(*) INTO v_eligible_adjustments_45d
    FROM public.attendance_adjustments a
    WHERE a.status IN ('rejected', 'pending_approval')
      AND a.created_at < v_cutoff_45d;

    -- 2. Count eligible 15-month attendance records & visitors (excluding consent/override protected records)
    SELECT COUNT(*) INTO v_eligible_attendance_15m
    FROM public.attendance_records ar
    JOIN public.activity_sessions s ON s.id = ar.session_id
    WHERE s.session_date < v_cutoff_15m_date
      AND NOT EXISTS (
          SELECT 1 FROM public.attendance_corrections c
          WHERE c.attendance_record_id = ar.id
            AND c.status IN ('applied', 'applied_admin_override')
      )
      AND (
          ar.correction_id IS NULL
          OR NOT EXISTS (
              SELECT 1 FROM public.attendance_corrections c2
              WHERE c2.id = ar.correction_id
                AND c2.status IN ('applied', 'applied_admin_override')
          )
      );

    SELECT COUNT(*) INTO v_eligible_visitors_15m
    FROM public.session_visitors sv
    JOIN public.activity_sessions s ON s.id = sv.session_id
    WHERE s.session_date < v_cutoff_15m_date
      AND NOT EXISTS (
          SELECT 1 FROM public.attendance_corrections c
          WHERE c.session_visitor_id = sv.id
            AND c.status IN ('applied', 'applied_admin_override')
      )
      AND (
          sv.correction_id IS NULL
          OR NOT EXISTS (
              SELECT 1 FROM public.attendance_corrections c2
              WHERE c2.id = sv.correction_id
                AND c2.status IN ('applied', 'applied_admin_override')
          )
      );

    SELECT COUNT(*) INTO v_eligible_agg_buckets
    FROM (
        SELECT DISTINCT
            EXTRACT(YEAR FROM s.session_date)::INT,
            EXTRACT(MONTH FROM s.session_date)::INT,
            ar.recorded_unit_id,
            s.activity_id
        FROM public.attendance_records ar
        JOIN public.activity_sessions s ON s.id = ar.session_id
        WHERE s.session_date < v_cutoff_15m_date
    ) buckets;

    -- Unit-level impact breakdown
    SELECT COALESCE(
        jsonb_agg(
            jsonb_build_object(
                'unitId', su.id,
                'unitName', su.unit_name,
                'eligibleAttendance15m', COALESCE(att_counts.cnt, 0),
                'eligibleVisitors15m', COALESCE(vis_counts.cnt, 0),
                'totalEligible', COALESCE(att_counts.cnt, 0) + COALESCE(vis_counts.cnt, 0)
            )
            ORDER BY su.unit_name
        ),
        '[]'::jsonb
    )
    INTO v_unit_breakdown
    FROM public.stake_units su
    LEFT JOIN (
        SELECT ar.recorded_unit_id AS unit_id, COUNT(*)::INT AS cnt
        FROM public.attendance_records ar
        JOIN public.activity_sessions s ON s.id = ar.session_id
        WHERE s.session_date < v_cutoff_15m_date
          AND NOT EXISTS (
              SELECT 1 FROM public.attendance_corrections c
              WHERE (c.attendance_record_id = ar.id OR c.id = ar.correction_id)
                AND c.status IN ('applied', 'applied_admin_override')
          )
        GROUP BY ar.recorded_unit_id
    ) att_counts ON att_counts.unit_id = su.id
    LEFT JOIN (
        SELECT sv.inviting_unit_id AS unit_id, COUNT(*)::INT AS cnt
        FROM public.session_visitors sv
        JOIN public.activity_sessions s ON s.id = sv.session_id
        WHERE s.session_date < v_cutoff_15m_date
          AND NOT EXISTS (
              SELECT 1 FROM public.attendance_corrections c
              WHERE (c.session_visitor_id = sv.id OR c.id = sv.correction_id)
                AND c.status IN ('applied', 'applied_admin_override')
          )
        GROUP BY sv.inviting_unit_id
    ) vis_counts ON vis_counts.unit_id = su.id;

    -- 3. Count strictly preserved governance, audit, report, and consent evidence records
    SELECT COUNT(*) INTO v_preserved_audit_logs FROM public.audit_logs;
    SELECT COUNT(*) INTO v_preserved_approved_reports FROM public.gathering_place_monthly_reports WHERE status = 'approved';
    SELECT COUNT(*) INTO v_preserved_approved_items
    FROM public.gathering_place_monthly_report_items i
    JOIN public.gathering_place_monthly_reports r ON r.id = i.report_id
    WHERE r.status = 'approved';
    SELECT COUNT(*) INTO v_preserved_report_history FROM public.gathering_place_report_history;
    SELECT COUNT(*) INTO v_preserved_applied_consent FROM public.attendance_corrections WHERE status = 'applied';
    SELECT COUNT(*) INTO v_preserved_applied_override FROM public.attendance_corrections WHERE status = 'applied_admin_override';
    SELECT COUNT(*) INTO v_preserved_members FROM public.members;

    v_eligible_json := jsonb_build_object(
        'operationalCorrections45d', v_eligible_corrections_45d,
        'consentDispatches45d', v_eligible_dispatches_45d,
        'operationalAdjustments45d', v_eligible_adjustments_45d,
        'attendanceRecords15m', v_eligible_attendance_15m,
        'sessionVisitors15m', v_eligible_visitors_15m,
        'monthlyAggregateBucketsToArchive', v_eligible_agg_buckets,
        'totalOperationalEligible', v_eligible_corrections_45d + v_eligible_dispatches_45d + v_eligible_adjustments_45d,
        'totalHistoricalAttendanceEligible', v_eligible_attendance_15m + v_eligible_visitors_15m
    );

    v_preserved_json := jsonb_build_object(
        'auditLogs', v_preserved_audit_logs,
        'approvedReports', v_preserved_approved_reports,
        'approvedReportItems', v_preserved_approved_items,
        'reportHistory', v_preserved_report_history,
        'appliedConsentCorrections', v_preserved_applied_consent,
        'appliedAdminOverrides', v_preserved_applied_override,
        'memberProfiles', v_preserved_members
    );

    v_completed_at := timezone('utc'::text, now());

    INSERT INTO public.retention_job_runs (
        policy_key,
        run_mode,
        status,
        trigger_source,
        triggered_by,
        reference_timestamp,
        lagos_cutoff_45d,
        lagos_cutoff_15m,
        automatic_deletion_enabled,
        eligible_counts,
        preserved_counts,
        unit_breakdown,
        started_at,
        completed_at
    )
    VALUES (
        'all_policies',
        'dry_run',
        'completed',
        COALESCE(NULLIF(btrim(p_trigger_source), ''), 'manual'),
        v_caller_id,
        p_reference_time,
        v_cutoff_45d,
        v_cutoff_15m,
        FALSE,
        v_eligible_json,
        v_preserved_json,
        v_unit_breakdown,
        v_started_at,
        v_completed_at
    )
    RETURNING id INTO v_run_id;

    INSERT INTO public.audit_logs (
        actor_id,
        action,
        target_record_id,
        target_table,
        outcome,
        metadata
    )
    VALUES (
        v_caller_id,
        'DATA_RETENTION_DRY_RUN_EXECUTED',
        v_run_id::text,
        'retention_job_runs',
        'success',
        jsonb_build_object(
            'trigger_source', p_trigger_source,
            'automatic_deletion_enabled', FALSE,
            'lagos_cutoff_45d', v_cutoff_45d,
            'lagos_cutoff_15m', v_cutoff_15m,
            'eligible_counts', v_eligible_json,
            'preserved_counts', v_preserved_json
        )
    );

    RETURN jsonb_build_object(
        'runId', v_run_id,
        'runMode', 'dry_run',
        'status', 'completed',
        'triggerSource', COALESCE(NULLIF(btrim(p_trigger_source), ''), 'manual'),
        'referenceTimestamp', p_reference_time,
        'lagosCutoff45d', v_cutoff_45d,
        'lagosCutoff15m', v_cutoff_15m,
        'automaticDeletionEnabled', v_any_live_enabled AND FALSE,
        'eligibleCounts', v_eligible_json,
        'preservedCounts', v_preserved_json,
        'unitBreakdown', v_unit_breakdown,
        'startedAt', v_started_at,
        'completedAt', v_completed_at
    );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.rpc_run_data_retention_dry_run(TEXT, TIMESTAMPTZ) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_run_data_retention_dry_run(TEXT, TIMESTAMPTZ) TO authenticated, service_role;

-- Guarded Live Retention Execution RPC (strictly blocked while automatic deletion is disabled)
CREATE OR REPLACE FUNCTION public.rpc_execute_data_retention(
    p_trigger_source TEXT DEFAULT 'manual'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_caller_id UUID := auth.uid();
    v_lagos_today DATE := (timezone('Africa/Lagos', now()))::date;
    v_live_allowed BOOLEAN := FALSE;
BEGIN
    IF auth.role() <> 'service_role' AND (v_caller_id IS NULL OR NOT public.is_system_admin(v_caller_id)) THEN
        RAISE EXCEPTION 'Permission denied.';
    END IF;

    SELECT EXISTS (
        SELECT 1 FROM public.retention_policies
        WHERE is_execution_enabled = TRUE AND dry_run_only = FALSE
    ) INTO v_live_allowed;

    IF NOT v_live_allowed THEN
        INSERT INTO public.retention_job_runs (
            policy_key,
            run_mode,
            status,
            trigger_source,
            triggered_by,
            lagos_cutoff_45d,
            lagos_cutoff_15m,
            automatic_deletion_enabled,
            error_message
        )
        VALUES (
            'all_policies',
            'blocked_live_attempt',
            'blocked',
            COALESCE(NULLIF(btrim(p_trigger_source), ''), 'manual'),
            v_caller_id,
            ((v_lagos_today - INTERVAL '45 days')::timestamp AT TIME ZONE 'Africa/Lagos'),
            ((v_lagos_today - INTERVAL '15 months')::timestamp AT TIME ZONE 'Africa/Lagos'),
            FALSE,
            'Automatic data deletion is disabled by governance policy. Only dry-run impact reporting is permitted.'
        );

        RAISE EXCEPTION 'Automatic data deletion is disabled by governance policy. Only dry-run impact reporting is permitted.';
    END IF;

    RETURN jsonb_build_object('status', 'disabled');
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_execute_data_retention(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_execute_data_retention(TEXT) TO service_role;

-- Optional Supabase pg_cron dry-run schedule (daily at 01:00 UTC = 02:00 Africa/Lagos):
-- SELECT cron.schedule(
--   'ysa-ams-retention-dry-run-daily',
--   '0 1 * * *',
--   $$SELECT public.rpc_run_data_retention_dry_run('pg_cron', now());$$
-- );

-- ============================================================================
-- PART B: INDIVIDUAL PARTICIPATION ANALYTICS FOUNDATION
-- ============================================================================

CREATE INDEX IF NOT EXISTS idx_attendance_analytics_member_session
ON public.attendance_records(member_id, session_id)
WHERE is_voided = FALSE;

CREATE INDEX IF NOT EXISTS idx_attendance_analytics_unit_session
ON public.attendance_records(recorded_unit_id, session_id)
WHERE is_voided = FALSE;

CREATE INDEX IF NOT EXISTS idx_visitors_analytics_unit_session
ON public.session_visitors(inviting_unit_id, session_id)
WHERE is_voided = FALSE;

-- Strict Analytics Access Check:
-- Allowed ONLY for active:
--   - system_admin
--   - stake_presidency
--   - stake_clerk (read-only)
--   - authorized ysa_leader (explicit stake-wide auth OR assigned units; unassigned fails closed)
--   - bishop WITH at least one valid 'bishop' ward assignment
-- Explicitly denied: branch_president, ward_clerk, branch_clerk, unassigned users
CREATE OR REPLACE FUNCTION public.can_access_individual_analytics(p_user_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public, pg_temp
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.user_profiles up
        JOIN public.user_roles ur
          ON ur.user_id = up.id
        WHERE up.id = p_user_id
          AND up.account_status = 'active'
          AND (
              ur.role_name IN ('system_admin', 'stake_presidency', 'stake_clerk')
              OR (
                  ur.role_name = 'ysa_leader'
                  AND (
                      public.is_explicit_stake_ysa_leader(p_user_id)
                      OR EXISTS (SELECT 1 FROM public.get_user_assigned_units(p_user_id))
                  )
              )
              OR (
                  ur.role_name = 'bishop'
                  AND EXISTS (
                      SELECT 1
                      FROM public.user_unit_assignments uua
                      JOIN public.stake_units su ON su.id = uua.unit_id
                      WHERE uua.user_id = p_user_id
                        AND uua.assigned_role = 'bishop'
                        AND su.is_active = TRUE
                  )
              )
          )
    );
$$;

REVOKE EXECUTE ON FUNCTION public.can_access_individual_analytics(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.can_access_individual_analytics(UUID) TO authenticated, anon;

-- Server-Scoped Individual Participation Analytics Dataset RPC
CREATE OR REPLACE FUNCTION public.rpc_get_individual_participation_analytics(
    p_start_date DATE,
    p_end_date DATE,
    p_unit_ids UUID[] DEFAULT NULL,
    p_activity_ids UUID[] DEFAULT NULL,
    p_class_names TEXT[] DEFAULT NULL,
    p_member_classification TEXT DEFAULT 'all',
    p_search_query TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_caller_id UUID := auth.uid();
    v_is_stake_wide BOOLEAN := FALSE;
    v_allowed_unit_ids UUID[] := NULL;
    v_effective_unit_ids UUID[] := NULL;
    v_is_bishop_only BOOLEAN := FALSE;
    v_is_stake_clerk_only BOOLEAN := FALSE;
    v_clean_search TEXT := NULLIF(lower(btrim(COALESCE(p_search_query, ''))), '');

    v_sessions JSONB := '[]'::jsonb;
    v_attendance JSONB := '[]'::jsonb;
    v_visitors JSONB := '[]'::jsonb;
    v_members JSONB := '[]'::jsonb;
    v_corrections JSONB := '[]'::jsonb;
BEGIN
    IF v_caller_id IS NULL THEN
        RAISE EXCEPTION 'Authentication required.';
    END IF;

    IF NOT public.can_access_individual_analytics(v_caller_id) THEN
        RAISE EXCEPTION 'Permission denied. Your role or unit assignment does not permit Individual Participation Analytics.';
    END IF;

    v_is_stake_wide := public.is_stake_wide_leader(v_caller_id)
        OR public.is_stake_clerk(v_caller_id)
        OR public.is_explicit_stake_ysa_leader(v_caller_id);

    SELECT (
        public.is_stake_clerk(v_caller_id)
        AND NOT public.is_stake_wide_leader(v_caller_id)
        AND NOT public.is_explicit_stake_ysa_leader(v_caller_id)
    ) INTO v_is_stake_clerk_only;

    IF NOT v_is_stake_wide THEN
        IF EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = v_caller_id AND role_name = 'ysa_leader') THEN
            SELECT COALESCE(array_agg(DISTINCT uua.unit_id), '{}')
            INTO v_allowed_unit_ids
            FROM public.user_unit_assignments uua
            JOIN public.stake_units su ON su.id = uua.unit_id
            WHERE uua.user_id = v_caller_id
              AND uua.assigned_role = 'ysa_leader'
              AND su.is_active = TRUE;
        ELSE
            -- Strictly bishop's assigned Ward(s) only
            v_is_bishop_only := TRUE;
            SELECT COALESCE(array_agg(DISTINCT uua.unit_id), '{}')
            INTO v_allowed_unit_ids
            FROM public.user_unit_assignments uua
            JOIN public.stake_units su ON su.id = uua.unit_id
            WHERE uua.user_id = v_caller_id
              AND uua.assigned_role = 'bishop'
              AND su.is_active = TRUE;
        END IF;

        IF p_unit_ids IS NOT NULL AND array_length(p_unit_ids, 1) > 0 THEN
            SELECT COALESCE(array_agg(u), '{}')
            INTO v_effective_unit_ids
            FROM unnest(v_allowed_unit_ids) u
            WHERE u = ANY(p_unit_ids);
        ELSE
            v_effective_unit_ids := v_allowed_unit_ids;
        END IF;
    ELSE
        IF p_unit_ids IS NOT NULL AND array_length(p_unit_ids, 1) > 0 THEN
            v_effective_unit_ids := p_unit_ids;
        ELSE
            v_effective_unit_ids := NULL;
        END IF;
    END IF;

    -- Fetch sessions within period (exclude cancelled/draft)
    SELECT COALESCE(
        jsonb_agg(
            jsonb_build_object(
                'id', s.id,
                'activityId', s.activity_id,
                'activityTitle', a.title,
                'activityCategory', a.category,
                'sessionTitle', s.session_title,
                'sessionDate', s.session_date,
                'startTime', s.start_time,
                'timezone', s.timezone,
                'status', s.status,
                'maxTerminals', s.max_terminals,
                'visitorRegistrationEnabled', s.visitor_registration_enabled,
                'participatingUnits', s.participating_units,
                'classOptions', COALESCE(s.class_options, a.class_options, '{}')
            )
            ORDER BY s.session_date ASC, s.start_time ASC
        ),
        '[]'::jsonb
    )
    INTO v_sessions
    FROM public.activity_sessions s
    JOIN public.activities a ON a.id = s.activity_id
    WHERE s.session_date BETWEEN p_start_date AND p_end_date
      AND s.status IN ('active', 'closed')
      AND s.cancelled_at IS NULL
      AND s.postponed_at IS NULL
      AND (p_activity_ids IS NULL OR array_length(p_activity_ids, 1) IS NULL OR s.activity_id = ANY(p_activity_ids));

    -- Fetch scoped active (non-voided) member attendance records
    IF COALESCE(p_member_classification, 'all') <> 'visitors_only' THEN
        SELECT COALESCE(
            jsonb_agg(
                jsonb_build_object(
                    'id', ar.id,
                    'sessionId', ar.session_id,
                    'memberId', ar.member_id,
                    'attendeeName', m.full_name,
                    'unitId', ar.recorded_unit_id,
                    'unitName', su.unit_name,
                    'selectedClass', ar.selected_class,
                    'checkInTime', ar.check_in_time,
                    'isNonMember', FALSE,
                    'correctionId', ar.correction_id,
                    'isManualAdjustment', ar.is_manual_adjustment
                )
                ORDER BY ar.check_in_time DESC
            ),
            '[]'::jsonb
        )
        INTO v_attendance
        FROM public.attendance_records ar
        JOIN public.activity_sessions s ON s.id = ar.session_id
        JOIN public.members m ON m.id = ar.member_id
        LEFT JOIN public.stake_units su ON su.id = ar.recorded_unit_id
        WHERE ar.is_voided = FALSE
          AND s.session_date BETWEEN p_start_date AND p_end_date
          AND s.status IN ('active', 'closed')
          AND s.cancelled_at IS NULL
          AND (v_effective_unit_ids IS NULL OR ar.recorded_unit_id = ANY(v_effective_unit_ids))
          AND (p_activity_ids IS NULL OR array_length(p_activity_ids, 1) IS NULL OR s.activity_id = ANY(p_activity_ids))
          AND (p_class_names IS NULL OR array_length(p_class_names, 1) IS NULL OR ar.selected_class = ANY(p_class_names))
          AND (v_clean_search IS NULL OR lower(m.full_name) LIKE '%' || v_clean_search || '%');
    END IF;

    -- Fetch scoped active (non-voided) visitor attendance records
    IF COALESCE(p_member_classification, 'all') <> 'members_only' THEN
        SELECT COALESCE(
            jsonb_agg(
                jsonb_build_object(
                    'id', sv.id,
                    'sessionId', sv.session_id,
                    'fullName', sv.full_name,
                    'contactPhone', sv.contact_phone,
                    'isChurchMember', sv.is_church_member,
                    'invitingUnitId', sv.inviting_unit_id,
                    'invitingUnitName', COALESCE(su.unit_name, 'Visitor'),
                    'selectedClass', sv.selected_class,
                    'correctionId', sv.correction_id,
                    'createdAt', sv.created_at
                )
                ORDER BY sv.created_at DESC
            ),
            '[]'::jsonb
        )
        INTO v_visitors
        FROM public.session_visitors sv
        JOIN public.activity_sessions s ON s.id = sv.session_id
        LEFT JOIN public.stake_units su ON su.id = sv.inviting_unit_id
        WHERE sv.is_voided = FALSE
          AND s.session_date BETWEEN p_start_date AND p_end_date
          AND s.status IN ('active', 'closed')
          AND s.cancelled_at IS NULL
          AND (
              v_effective_unit_ids IS NULL
              OR (sv.inviting_unit_id IS NOT NULL AND sv.inviting_unit_id = ANY(v_effective_unit_ids))
          )
          AND (p_activity_ids IS NULL OR array_length(p_activity_ids, 1) IS NULL OR s.activity_id = ANY(p_activity_ids))
          AND (p_class_names IS NULL OR array_length(p_class_names, 1) IS NULL OR sv.selected_class = ANY(p_class_names))
          AND (v_clean_search IS NULL OR lower(sv.full_name) LIKE '%' || v_clean_search || '%');
    END IF;

    -- Fetch scoped members directory (for missed sessions & zero-attendance identification)
    IF COALESCE(p_member_classification, 'all') <> 'visitors_only' THEN
        SELECT COALESCE(
            jsonb_agg(
                jsonb_build_object(
                    'id', m.id,
                    'fullName', m.full_name,
                    'homeUnitId', m.home_unit_id,
                    'homeUnitName', su.unit_name,
                    'isActive', m.is_active,
                    'phoneNumber', m.phone_number,
                    'email', m.email
                )
                ORDER BY m.full_name ASC
            ),
            '[]'::jsonb
        )
        INTO v_members
        FROM public.members m
        LEFT JOIN public.stake_units su ON su.id = m.home_unit_id
        WHERE m.is_active = TRUE
          AND (v_effective_unit_ids IS NULL OR m.home_unit_id = ANY(v_effective_unit_ids))
          AND (v_clean_search IS NULL OR lower(m.full_name) LIKE '%' || v_clean_search || '%');
    END IF;

    -- Fetch scoped applied corrections for individual audit attribution
    SELECT COALESCE(
        jsonb_agg(
            jsonb_build_object(
                'id', c.id,
                'sessionId', c.session_id,
                'correctionType', c.correction_type,
                'status', c.status,
                'isAdminOverride', c.is_admin_override,
                'oldValues', c.old_values,
                'newValues', c.new_values,
                'targetMemberId', c.target_member_id,
                'targetUnitId', c.target_unit_id,
                'reason', c.reason,
                'appliedAt', c.applied_at
            )
            ORDER BY c.applied_at DESC
        ),
        '[]'::jsonb
    )
    INTO v_corrections
    FROM public.attendance_corrections c
    JOIN public.activity_sessions s ON s.id = c.session_id
    WHERE c.status IN ('applied', 'applied_admin_override')
      AND s.session_date BETWEEN p_start_date AND p_end_date
      AND (
          v_effective_unit_ids IS NULL
          OR c.target_unit_id = ANY(v_effective_unit_ids)
          OR (
              NULLIF(c.old_values->>'unitId', '') IS NOT NULL
              AND (c.old_values->>'unitId')::uuid = ANY(v_effective_unit_ids)
          )
      );

    RETURN jsonb_build_object(
        'scope', jsonb_build_object(
            'isStakeWide', v_is_stake_wide,
            'isBishopOnly', v_is_bishop_only,
            'isReadOnly', v_is_stake_clerk_only,
            'allowedUnitIds', v_allowed_unit_ids,
            'effectiveUnitIds', v_effective_unit_ids
        ),
        'sessions', v_sessions,
        'attendanceRecords', v_attendance,
        'sessionVisitors', v_visitors,
        'members', v_members,
        'appliedCorrections', v_corrections
    );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.rpc_get_individual_participation_analytics(DATE, DATE, UUID[], UUID[], TEXT[], TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_get_individual_participation_analytics(DATE, DATE, UUID[], UUID[], TEXT[], TEXT, TEXT) TO authenticated;

COMMIT;
