-- ============================================================================
-- YSA Attendance Management System (YSA AMS)
-- Stake: Abeokuta Nigeria Obantoko Stake
-- Module: YSA Leader Reporting, Fail-Closed Scope, Report Immutability & Unit Serials
-- Migration: 20261127000018_ysa_leader_reporting_and_unit_serials.sql
-- ============================================================================
-- Purpose:
--   1. Fail-Closed Stake YSA Leader Authorization:
--      - Adds public.user_roles.is_stake_wide_authorized (default FALSE).
--      - Adds public.is_explicit_stake_ysa_leader(UUID) requiring EITHER explicit
--        is_stake_wide_authorized = TRUE OR matching user_unit_assignments covering
--        all active stake_units (missing/incomplete assignments fail closed).
--      - Adds admin-only RPC rpc_set_ysa_leader_stake_wide_authorization.
--   2. Enable YSA Leader Report Generation with Mandatory Approval:
--      - Updates public.can_generate_gathering_place_report(UUID) to allow
--        authorized ysa_leader accounts (either stake-wide or unit-assigned).
--      - Preserves public.can_approve_gathering_place_report(UUID) strictly for
--        active system_admin or verified Stake President (never ysa_leader).
--   3. Preserve Immutable Approved Monthly Report Snapshots:
--      - Adds parent_report_id column on gathering_place_monthly_reports to track
--        version chains without overwriting approved snapshots.
--      - Adds BEFORE UPDATE OR DELETE trigger protecting approved reports from
--        mutation or deletion (allowing only revision flag updates or archiving).
--      - Adds BEFORE INSERT OR UPDATE OR DELETE trigger protecting items belonging
--        to approved reports.
--      - Updates rpc_create_gathering_place_monthly_report,
--        rpc_review_gathering_place_monthly_report, and
--        rpc_regenerate_gathering_place_monthly_report with strict role,
--        signatory, immutability, and version-chain enforcement.
--   4. Least-Privilege RLS & Deterministic Per-Unit Ordering Index:
--      - Updates SELECT RLS on members, attendance_records, session_visitors,
--        gathering_place_monthly_reports, and gathering_place_monthly_report_items.
--      - Adds composite index on (report_id, unit_name, serial_number, attendee_name).
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- PART 1: ADDITIVE SCHEMA EXTENSIONS & INDEXES
-- ----------------------------------------------------------------------------

ALTER TABLE public.user_roles
ADD COLUMN IF NOT EXISTS is_stake_wide_authorized BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE public.gathering_place_monthly_reports
ADD COLUMN IF NOT EXISTS parent_report_id UUID REFERENCES public.gathering_place_monthly_reports(id) ON DELETE RESTRICT;

CREATE INDEX IF NOT EXISTS idx_gp_reports_parent
ON public.gathering_place_monthly_reports(parent_report_id);

CREATE INDEX IF NOT EXISTS idx_gp_items_report_unit_serial
ON public.gathering_place_monthly_report_items(report_id, unit_name, serial_number, attendee_name);

-- ----------------------------------------------------------------------------
-- PART 2: FAIL-CLOSED YSA LEADER & REPORTING AUTHORIZATION HELPERS
-- ----------------------------------------------------------------------------

-- Explicit Stake-Wide YSA Leader check:
-- NEVER grants stake-wide access merely because user_unit_assignments is empty.
-- Requires active account, role 'ysa_leader', AND either:
--   (a) user_roles.is_stake_wide_authorized = TRUE, OR
--   (b) matching user_unit_assignments (assigned_role = 'ysa_leader') covering
--       every active unit in public.stake_units (when active units > 0).
CREATE OR REPLACE FUNCTION public.is_explicit_stake_ysa_leader(p_user_id UUID)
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
          AND ur.role_name = 'ysa_leader'
          AND (
              ur.is_stake_wide_authorized = TRUE
              OR (
                  (SELECT count(*) FROM public.stake_units WHERE is_active = TRUE) > 0
                  AND (
                      SELECT count(DISTINCT uua.unit_id)
                      FROM public.user_unit_assignments uua
                      JOIN public.stake_units su
                        ON su.id = uua.unit_id
                      WHERE uua.user_id = p_user_id
                        AND uua.assigned_role = 'ysa_leader'
                        AND su.is_active = TRUE
                  ) >= (SELECT count(*) FROM public.stake_units WHERE is_active = TRUE)
              )
          )
    );
$$;

REVOKE EXECUTE ON FUNCTION public.is_explicit_stake_ysa_leader(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_explicit_stake_ysa_leader(UUID) TO authenticated;

-- Admin-only RPC to explicitly grant or revoke stake-wide YSA leader authorization
CREATE OR REPLACE FUNCTION public.rpc_set_ysa_leader_stake_wide_authorization(
    p_user_id UUID,
    p_authorized BOOLEAN
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_caller_id UUID := auth.uid();
    v_updated_count INT := 0;
BEGIN
    IF v_caller_id IS NULL THEN
        RAISE EXCEPTION 'Authentication required.';
    END IF;

    IF NOT public.is_system_admin(v_caller_id) THEN
        RAISE EXCEPTION 'Permission denied. Only System Administrators may manage stake-wide YSA Leader authorization.';
    END IF;

    UPDATE public.user_roles
    SET is_stake_wide_authorized = COALESCE(p_authorized, FALSE)
    WHERE user_id = p_user_id
      AND role_name = 'ysa_leader';

    GET DIAGNOSTICS v_updated_count = ROW_COUNT;

    IF v_updated_count = 0 THEN
        RAISE EXCEPTION 'Target user does not hold the ysa_leader role.';
    END IF;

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
        'YSA_LEADER_STAKE_WIDE_AUTH_UPDATED',
        p_user_id::TEXT,
        'user_roles',
        'success',
        jsonb_build_object(
            'target_user_id', p_user_id,
            'is_stake_wide_authorized', COALESCE(p_authorized, FALSE)
        )
    );

    RETURN jsonb_build_object(
        'success', TRUE,
        'userId', p_user_id,
        'isStakeWideAuthorized', COALESCE(p_authorized, FALSE)
    );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.rpc_set_ysa_leader_stake_wide_authorization(UUID, BOOLEAN) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_set_ysa_leader_stake_wide_authorization(UUID, BOOLEAN) TO authenticated;

-- Report Generation Authorization:
-- Allowed: active system_admin, stake_presidency, stake_clerk, OR ysa_leader
-- who has EITHER explicit stake-wide authorization OR at least one valid unit assignment.
-- Unassigned ysa_leader without explicit stake-wide authorization FAILS CLOSED.
CREATE OR REPLACE FUNCTION public.can_generate_gathering_place_report(p_user_id UUID)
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
          )
    );
$$;

REVOKE EXECUTE ON FUNCTION public.can_generate_gathering_place_report(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.can_generate_gathering_place_report(UUID) TO authenticated, anon;

-- Report Approval Authorization (Strictly Preserved):
-- ONLY active system_admin or verified Stake President (is_stake_president = TRUE).
-- Stake YSA Leaders can NEVER approve reports.
CREATE OR REPLACE FUNCTION public.can_approve_gathering_place_report(p_user_id UUID)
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
              ur.role_name = 'system_admin'
              OR (ur.role_name = 'stake_presidency' AND ur.is_stake_president = TRUE)
          )
    );
$$;

REVOKE EXECUTE ON FUNCTION public.can_approve_gathering_place_report(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.can_approve_gathering_place_report(UUID) TO authenticated, anon;

-- ----------------------------------------------------------------------------
-- PART 3: FAIL-CLOSED SELECT RLS POLICIES FOR STAKE & UNIT DATA
-- ----------------------------------------------------------------------------

-- 3A. Members SELECT policy: includes explicit stake-wide YSA leaders;
-- unit-scoped YSA leaders remain strictly scoped to their assigned units;
-- unassigned YSA leaders fail closed (0 rows).
DROP POLICY IF EXISTS policy_members_view ON public.members;
CREATE POLICY policy_members_view ON public.members
FOR SELECT TO authenticated
USING (
    public.is_stake_wide_leader(auth.uid())
    OR public.is_stake_clerk(auth.uid())
    OR public.is_explicit_stake_ysa_leader(auth.uid())
    OR home_unit_id IN (SELECT unit_id FROM public.get_user_assigned_units(auth.uid()))
);

-- 3B. Attendance Records SELECT policy:
DROP POLICY IF EXISTS policy_attendance_view ON public.attendance_records;
CREATE POLICY policy_attendance_view ON public.attendance_records
FOR SELECT TO authenticated
USING (
    public.is_stake_wide_leader(auth.uid())
    OR public.is_stake_clerk(auth.uid())
    OR public.is_explicit_stake_ysa_leader(auth.uid())
    OR recorded_unit_id IN (SELECT unit_id FROM public.get_user_assigned_units(auth.uid()))
);

-- 3C. Session Visitors SELECT policy:
DROP POLICY IF EXISTS policy_visitors_view ON public.session_visitors;
CREATE POLICY policy_visitors_view ON public.session_visitors
FOR SELECT TO authenticated
USING (
    public.is_stake_wide_leader(auth.uid())
    OR public.is_stake_clerk(auth.uid())
    OR public.is_explicit_stake_ysa_leader(auth.uid())
    OR (
        inviting_unit_id IS NOT NULL
        AND inviting_unit_id IN (SELECT unit_id FROM public.get_user_assigned_units(auth.uid()))
    )
);

-- 3D. Gathering Place Monthly Reports SELECT policy:
-- - Stake-wide roles (system_admin, stake_presidency, stake_clerk, explicit stake-wide ysa_leader): all reports.
-- - Unit-assigned ysa_leader (incomplete unit assignments): ONLY reports they generated OR reports overlapping their assigned units.
-- - Unassigned ysa_leader (no explicit auth & no unit assignments): fails closed (0 rows).
-- - Unit leaders (bishop, branch_president, ward_clerk, branch_clerk): ONLY 'approved' reports containing their unit.
DROP POLICY IF EXISTS policy_gp_monthly_reports_select ON public.gathering_place_monthly_reports;
CREATE POLICY policy_gp_monthly_reports_select
ON public.gathering_place_monthly_reports
FOR SELECT
TO authenticated
USING (
    public.is_stake_wide_leader(auth.uid())
    OR public.is_stake_clerk(auth.uid())
    OR public.is_explicit_stake_ysa_leader(auth.uid())
    OR (
        public.can_generate_gathering_place_report(auth.uid())
        AND (
            generated_by = auth.uid()
            OR EXISTS (
                SELECT 1
                FROM public.get_user_assigned_units(auth.uid()) uau
                WHERE uau.unit_id = ANY(gathering_place_monthly_reports.unit_ids)
            )
        )
    )
    OR (
        status = 'approved'
        AND EXISTS (
            SELECT 1
            FROM public.get_user_assigned_units(auth.uid()) uau
            WHERE uau.unit_id = ANY(gathering_place_monthly_reports.unit_ids)
        )
    )
);

-- 3E. Gathering Place Monthly Report Items SELECT policy:
DROP POLICY IF EXISTS policy_gp_report_items_select ON public.gathering_place_monthly_report_items;
CREATE POLICY policy_gp_report_items_select
ON public.gathering_place_monthly_report_items
FOR SELECT
TO authenticated
USING (
    public.is_stake_wide_leader(auth.uid())
    OR public.is_stake_clerk(auth.uid())
    OR public.is_explicit_stake_ysa_leader(auth.uid())
    OR (
        public.can_generate_gathering_place_report(auth.uid())
        AND (
            EXISTS (
                SELECT 1
                FROM public.gathering_place_monthly_reports r
                WHERE r.id = gathering_place_monthly_report_items.report_id
                  AND r.generated_by = auth.uid()
            )
            OR EXISTS (
                SELECT 1
                FROM public.get_user_assigned_units(auth.uid()) uau
                WHERE uau.unit_id = gathering_place_monthly_report_items.unit_id
            )
        )
    )
    OR (
        EXISTS (
            SELECT 1
            FROM public.gathering_place_monthly_reports r
            WHERE r.id = gathering_place_monthly_report_items.report_id
              AND r.status = 'approved'
        )
        AND EXISTS (
            SELECT 1
            FROM public.get_user_assigned_units(auth.uid()) uau
            WHERE uau.unit_id = gathering_place_monthly_report_items.unit_id
        )
    )
);

-- 3F. Stake Leader Signatures SELECT policy (allows authorized YSA leaders to select signatory):
DROP POLICY IF EXISTS policy_stake_leader_signatures_select ON public.stake_leader_signatures;
CREATE POLICY policy_stake_leader_signatures_select
ON public.stake_leader_signatures
FOR SELECT
TO authenticated
USING (
    public.can_generate_gathering_place_report(auth.uid())
    OR auth.uid() = user_id
);

-- ----------------------------------------------------------------------------
-- PART 4: IMMUTABILITY PROTECTION FOR APPROVED REPORT SNAPSHOTS
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.fn_protect_approved_gathering_place_report()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        IF OLD.status = 'approved' THEN
            RAISE EXCEPTION 'Approved Gathering Place monthly reports are immutable historical snapshots and cannot be deleted.';
        END IF;
        RETURN OLD;
    END IF;

    IF TG_OP = 'UPDATE' AND OLD.status = 'approved' THEN
        -- Only allow revision flagging, updated_at touch, or transition from approved -> archived
        IF NEW.status IS DISTINCT FROM OLD.status AND NEW.status <> 'archived' THEN
            RAISE EXCEPTION 'Approved Gathering Place monthly reports are immutable historical snapshots. Create a new revised report version instead.';
        END IF;

        IF NEW.report_title IS DISTINCT FROM OLD.report_title
           OR NEW.reporting_year IS DISTINCT FROM OLD.reporting_year
           OR NEW.reporting_month IS DISTINCT FROM OLD.reporting_month
           OR NEW.month_name IS DISTINCT FROM OLD.month_name
           OR NEW.version IS DISTINCT FROM OLD.version
           OR NEW.expected_visits_per_ya IS DISTINCT FROM OLD.expected_visits_per_ya
           OR NEW.total_eligible_occurrences IS DISTINCT FROM OLD.total_eligible_occurrences
           OR NEW.minimum_visit_threshold IS DISTINCT FROM OLD.minimum_visit_threshold
           OR NEW.filter_criteria IS DISTINCT FROM OLD.filter_criteria
           OR NEW.leader_snapshot IS DISTINCT FROM OLD.leader_snapshot
           OR NEW.summary_metrics IS DISTINCT FROM OLD.summary_metrics
           OR NEW.unit_ids IS DISTINCT FROM OLD.unit_ids
           OR NEW.generated_by IS DISTINCT FROM OLD.generated_by
           OR NEW.generated_at IS DISTINCT FROM OLD.generated_at
           OR NEW.approved_by IS DISTINCT FROM OLD.approved_by
           OR NEW.approved_at IS DISTINCT FROM OLD.approved_at
           OR NEW.approval_note IS DISTINCT FROM OLD.approval_note
           OR NEW.signatory_role IS DISTINCT FROM OLD.signatory_role
           OR NEW.signed_at IS DISTINCT FROM OLD.signed_at
           OR NEW.parent_report_id IS DISTINCT FROM OLD.parent_report_id
        THEN
            RAISE EXCEPTION 'Approved Gathering Place monthly report snapshots cannot be modified. Generate a new version instead.';
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_approved_gathering_place_report ON public.gathering_place_monthly_reports;
CREATE TRIGGER trg_protect_approved_gathering_place_report
BEFORE UPDATE OR DELETE ON public.gathering_place_monthly_reports
FOR EACH ROW
EXECUTE FUNCTION public.fn_protect_approved_gathering_place_report();

CREATE OR REPLACE FUNCTION public.fn_protect_approved_report_items()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
    v_target_report_id UUID;
    v_report_status TEXT;
BEGIN
    v_target_report_id := CASE WHEN TG_OP = 'DELETE' THEN OLD.report_id ELSE NEW.report_id END;

    SELECT status INTO v_report_status
    FROM public.gathering_place_monthly_reports
    WHERE id = v_target_report_id;

    IF v_report_status = 'approved' THEN
        RAISE EXCEPTION 'Participant rows of an approved Gathering Place monthly report are immutable.';
    END IF;

    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_approved_report_items ON public.gathering_place_monthly_report_items;
CREATE TRIGGER trg_protect_approved_report_items
BEFORE INSERT OR UPDATE OR DELETE ON public.gathering_place_monthly_report_items
FOR EACH ROW
EXECUTE FUNCTION public.fn_protect_approved_report_items();

-- ----------------------------------------------------------------------------
-- PART 5: HARDENED REPORT CREATION, REVIEW & VERSIONED REVISION RPCS
-- ----------------------------------------------------------------------------

-- Drop exact Migration 16 12-argument overload so PostgREST sees one clean function
DROP FUNCTION IF EXISTS public.rpc_create_gathering_place_monthly_report(
    TEXT, INT, INT, TEXT, INT, INT, INT, JSONB, JSONB, JSONB, UUID[], JSONB
);

CREATE OR REPLACE FUNCTION public.rpc_create_gathering_place_monthly_report(
    p_report_title TEXT,
    p_reporting_year INT,
    p_reporting_month INT,
    p_month_name TEXT,
    p_expected_visits_per_ya INT,
    p_total_eligible_occurrences INT,
    p_minimum_visit_threshold INT,
    p_filter_criteria JSONB,
    p_leader_snapshot JSONB,
    p_summary_metrics JSONB,
    p_unit_ids UUID[],
    p_items JSONB,
    p_parent_report_id UUID DEFAULT NULL
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_caller_id UUID := auth.uid();
    v_report_id UUID;
    v_is_admin BOOLEAN;
    v_is_president BOOLEAN;
    v_is_stake_wide BOOLEAN;
    v_initial_status TEXT;
    v_item RECORD;
    v_caller_profile RECORD;
    v_parent_report RECORD;
    v_version INT := 1;
    v_signatory_id_raw TEXT;
    v_signatory_id UUID;
    v_signatory_role TEXT;
    v_signed_at TIMESTAMPTZ;
    v_unit_id UUID;
BEGIN
    IF v_caller_id IS NULL THEN
        RAISE EXCEPTION 'Authentication required.';
    END IF;

    IF NOT public.can_generate_gathering_place_report(v_caller_id) THEN
        RAISE EXCEPTION 'Permission denied. Only authorized System Administrator, Stake Presidency, Stake Clerk, or Stake/Unit YSA Leader may generate reports.';
    END IF;

    IF p_unit_ids IS NULL OR COALESCE(array_length(p_unit_ids, 1), 0) = 0 THEN
        RAISE EXCEPTION 'At least one unit must be selected to generate a report.';
    END IF;

    -- Verify unit scope for unit-restricted YSA Leaders (fail closed on unassigned units)
    v_is_stake_wide := public.is_stake_wide_leader(v_caller_id)
        OR public.is_stake_clerk(v_caller_id)
        OR public.is_explicit_stake_ysa_leader(v_caller_id);

    IF NOT v_is_stake_wide THEN
        FOREACH v_unit_id IN ARRAY p_unit_ids
        LOOP
            IF NOT EXISTS (
                SELECT 1
                FROM public.get_user_assigned_units(v_caller_id) uau
                WHERE uau.unit_id = v_unit_id
            ) THEN
                RAISE EXCEPTION 'Permission denied: You are not authorized to generate reports for one or more selected units.';
            END IF;
        END LOOP;
    END IF;

    -- Validate Signatory: strictly stake_presidency or ysa_leader
    v_signatory_role := NULLIF(BTRIM(COALESCE(p_leader_snapshot->>'role', '')), '');
    IF v_signatory_role IS NOT NULL AND v_signatory_role NOT IN ('stake_presidency', 'ysa_leader') THEN
        RAISE EXCEPTION 'Invalid signatory: Only Stake Presidency or Stake YSA Leader can provide Stake YSA Leader Sign-Off.';
    END IF;

    v_signatory_id_raw := NULLIF(BTRIM(COALESCE(p_leader_snapshot->>'userId', '')), '');
    IF v_signatory_id_raw IS NOT NULL AND v_signatory_id_raw ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' THEN
        v_signatory_id := v_signatory_id_raw::UUID;
        IF NOT public.can_sign_gathering_place_report(v_signatory_id) THEN
            RAISE EXCEPTION 'Invalid signatory user: Selected leader does not hold stake_presidency or ysa_leader role.';
        END IF;
    END IF;

    -- Resolve parent version chain if revising an existing report
    IF p_parent_report_id IS NOT NULL THEN
        SELECT * INTO v_parent_report
        FROM public.gathering_place_monthly_reports
        WHERE id = p_parent_report_id;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Parent report for revision (%) was not found.', p_parent_report_id;
        END IF;

        v_version := COALESCE(v_parent_report.version, 1) + 1;
    END IF;

    -- Determine direct approval eligibility (strictly system_admin or verified Stake President)
    SELECT EXISTS (
        SELECT 1 FROM public.user_roles WHERE user_id = v_caller_id AND role_name = 'system_admin'
    ) INTO v_is_admin;

    SELECT public.is_stake_president(v_caller_id) INTO v_is_president;

    IF v_is_admin OR v_is_president THEN
        v_initial_status := 'approved';
    ELSE
        v_initial_status := 'generated_pending_approval';
    END IF;

    SELECT full_name, email INTO v_caller_profile
    FROM public.user_profiles
    WHERE id = v_caller_id;

    v_signed_at := timezone('utc'::text, now());

    -- Insert header initially as 'generated_pending_approval' so BEFORE INSERT trigger
    -- trg_protect_approved_report_items permits populating snapshot rows prior to locking.
    INSERT INTO public.gathering_place_monthly_reports (
        report_title,
        reporting_year,
        reporting_month,
        month_name,
        status,
        version,
        parent_report_id,
        expected_visits_per_ya,
        total_eligible_occurrences,
        minimum_visit_threshold,
        filter_criteria,
        leader_snapshot,
        summary_metrics,
        unit_ids,
        generated_by,
        generated_at,
        approved_by,
        approved_at,
        approval_note,
        signatory_role,
        signed_at
    )
    VALUES (
        p_report_title,
        p_reporting_year,
        p_reporting_month,
        p_month_name,
        'generated_pending_approval',
        v_version,
        p_parent_report_id,
        p_expected_visits_per_ya,
        p_total_eligible_occurrences,
        p_minimum_visit_threshold,
        p_filter_criteria,
        p_leader_snapshot,
        p_summary_metrics,
        p_unit_ids,
        v_caller_id,
        timezone('utc'::text, now()),
        NULL,
        NULL,
        NULL,
        v_signatory_role,
        v_signed_at
    )
    RETURNING id INTO v_report_id;

    -- Insert participant row items while verifying item-level unit scope
    IF p_items IS NOT NULL AND jsonb_array_length(p_items) > 0 THEN
        FOR v_item IN SELECT * FROM jsonb_to_recordset(p_items) AS x(
            serial_number INT,
            member_id UUID,
            attendee_name TEXT,
            unit_id UUID,
            unit_name TEXT,
            class_group_display TEXT,
            total_visits INT,
            attended_session_ids UUID[]
        )
        LOOP
            IF NOT v_is_stake_wide THEN
                IF v_item.unit_id IS NULL OR NOT EXISTS (
                    SELECT 1
                    FROM public.get_user_assigned_units(v_caller_id) uau
                    WHERE uau.unit_id = v_item.unit_id
                ) THEN
                    RAISE EXCEPTION 'Permission denied: Report item belongs to an unauthorized unit.';
                END IF;
            END IF;

            INSERT INTO public.gathering_place_monthly_report_items (
                report_id,
                serial_number,
                member_id,
                attendee_name,
                unit_id,
                unit_name,
                class_group_display,
                total_visits,
                attended_session_ids
            )
            VALUES (
                v_report_id,
                v_item.serial_number,
                v_item.member_id,
                v_item.attendee_name,
                v_item.unit_id,
                v_item.unit_name,
                v_item.class_group_display,
                v_item.total_visits,
                COALESCE(v_item.attended_session_ids, '{}')
            );
        END LOOP;
    END IF;

    -- Transition to approved AFTER all participant rows are inserted, locking the immutable snapshot
    IF v_initial_status = 'approved' THEN
        UPDATE public.gathering_place_monthly_reports
        SET status = 'approved',
            approved_by = v_caller_id,
            approved_at = timezone('utc'::text, now()),
            approval_note = 'Directly approved upon generation by authorized executive.',
            updated_at = timezone('utc'::text, now())
        WHERE id = v_report_id;
    END IF;

    -- If this is a directly approved revision of a parent approved report, clear parent pending flag
    -- without altering any snapshot fields on the immutable parent record.
    IF v_initial_status = 'approved' AND p_parent_report_id IS NOT NULL THEN
        UPDATE public.gathering_place_monthly_reports
        SET has_pending_revision = FALSE,
            revision_trigger_reason = 'Superseded by approved version v' || v_version,
            updated_at = timezone('utc'::text, now())
        WHERE id = p_parent_report_id
          AND status = 'approved';
    END IF;

    -- Record history
    INSERT INTO public.gathering_place_report_history (
        report_id,
        action,
        actor_id,
        actor_role,
        actor_name,
        comment,
        version,
        snapshot_summary
    )
    VALUES (
        v_report_id,
        CASE WHEN v_initial_status = 'approved' THEN 'generated_and_approved' ELSE 'generated' END,
        v_caller_id,
        CASE
            WHEN v_is_admin THEN 'system_admin'
            WHEN v_is_president THEN 'stake_president'
            WHEN public.is_stake_clerk(v_caller_id) THEN 'stake_clerk'
            WHEN EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = v_caller_id AND role_name = 'ysa_leader') THEN 'ysa_leader'
            ELSE 'stake_leadership'
        END,
        COALESCE(v_caller_profile.full_name, 'Authorized Leader'),
        CASE
            WHEN v_initial_status = 'approved' THEN 'Report generated and directly approved.'
            ELSE 'Report generated and submitted for Stake President approval.'
        END,
        v_version,
        p_summary_metrics
    );

    -- Append to system audit logs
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
        'GATHERING_PLACE_REPORT_CREATED',
        v_report_id::text,
        'gathering_place_monthly_reports',
        'success',
        jsonb_build_object(
            'title', p_report_title,
            'status', v_initial_status,
            'version', v_version,
            'parent_report_id', p_parent_report_id,
            'year', p_reporting_year,
            'month', p_reporting_month,
            'expected_visits', p_expected_visits_per_ya,
            'total_items', COALESCE(jsonb_array_length(p_items), 0)
        )
    );

    RETURN v_report_id;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.rpc_create_gathering_place_monthly_report(
    TEXT, INT, INT, TEXT, INT, INT, INT, JSONB, JSONB, JSONB, UUID[], JSONB, UUID
) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_create_gathering_place_monthly_report(
    TEXT, INT, INT, TEXT, INT, INT, INT, JSONB, JSONB, JSONB, UUID[], JSONB, UUID
) TO authenticated;

-- Update rpc_review_gathering_place_monthly_report to enforce approval boundaries & revision supersession
CREATE OR REPLACE FUNCTION public.rpc_review_gathering_place_monthly_report(
    p_report_id UUID,
    p_action TEXT, -- 'approve', 'disapprove', 'request_correction'
    p_comment TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_caller_id UUID := auth.uid();
    v_report RECORD;
    v_caller_profile RECORD;
    v_new_status TEXT;
    v_actor_role TEXT;
BEGIN
    IF v_caller_id IS NULL THEN
        RAISE EXCEPTION 'Authentication required.';
    END IF;

    IF NOT public.can_approve_gathering_place_report(v_caller_id) THEN
        RAISE EXCEPTION 'Permission denied. Only the Stake President or System Administrator can review reports.';
    END IF;

    SELECT * INTO v_report
    FROM public.gathering_place_monthly_reports
    WHERE id = p_report_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Report not found.';
    END IF;

    -- Approved reports are immutable historical snapshots
    IF v_report.status = 'approved' THEN
        IF p_action = 'approve' THEN
            RETURN jsonb_build_object('success', true, 'status', 'approved', 'message', 'Report is already approved.');
        END IF;
        RAISE EXCEPTION 'Approved Gathering Place monthly reports are immutable and cannot be altered.';
    END IF;

    SELECT full_name INTO v_caller_profile
    FROM public.user_profiles
    WHERE id = v_caller_id;

    IF EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = v_caller_id AND role_name = 'system_admin') THEN
        v_actor_role := 'system_admin';
    ELSE
        v_actor_role := 'stake_president';
    END IF;

    IF p_action = 'approve' THEN
        v_new_status := 'approved';
        UPDATE public.gathering_place_monthly_reports
        SET status = 'approved',
            approved_by = v_caller_id,
            approved_at = timezone('utc'::text, now()),
            approval_note = p_comment,
            disapproved_by = NULL,
            disapproved_at = NULL,
            disapproval_reason = NULL,
            correction_requested_by = NULL,
            correction_requested_at = NULL,
            correction_comment = NULL,
            updated_at = timezone('utc'::text, now())
        WHERE id = p_report_id;

        -- If this was a revision of a previously approved report, clear its pending flag
        IF v_report.parent_report_id IS NOT NULL THEN
            UPDATE public.gathering_place_monthly_reports
            SET has_pending_revision = FALSE,
                revision_trigger_reason = 'Superseded by approved version v' || v_report.version,
                updated_at = timezone('utc'::text, now())
            WHERE id = v_report.parent_report_id
              AND status = 'approved';
        END IF;

    ELSIF p_action = 'disapprove' THEN
        IF p_comment IS NULL OR BTRIM(p_comment) = '' THEN
            RAISE EXCEPTION 'A reason is required when disapproving a report.';
        END IF;
        v_new_status := 'disapproved';
        UPDATE public.gathering_place_monthly_reports
        SET status = 'disapproved',
            disapproved_by = v_caller_id,
            disapproved_at = timezone('utc'::text, now()),
            disapproval_reason = p_comment,
            updated_at = timezone('utc'::text, now())
        WHERE id = p_report_id;

    ELSIF p_action = 'request_correction' THEN
        IF p_comment IS NULL OR BTRIM(p_comment) = '' THEN
            RAISE EXCEPTION 'A comment explaining the required correction is required.';
        END IF;
        v_new_status := 'correction_requested';
        UPDATE public.gathering_place_monthly_reports
        SET status = 'correction_requested',
            correction_requested_by = v_caller_id,
            correction_requested_at = timezone('utc'::text, now()),
            correction_comment = p_comment,
            updated_at = timezone('utc'::text, now())
        WHERE id = p_report_id;

    ELSE
        RAISE EXCEPTION 'Invalid review action "%". Must be approve, disapprove, or request_correction.', p_action;
    END IF;

    -- Record history
    INSERT INTO public.gathering_place_report_history (
        report_id,
        action,
        actor_id,
        actor_role,
        actor_name,
        comment,
        version
    )
    VALUES (
        p_report_id,
        v_new_status,
        v_caller_id,
        v_actor_role,
        COALESCE(v_caller_profile.full_name, 'Reviewing Leader'),
        p_comment,
        v_report.version
    );

    -- Append audit log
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
        'GATHERING_PLACE_REPORT_REVIEWED',
        p_report_id::text,
        'gathering_place_monthly_reports',
        'success',
        jsonb_build_object(
            'action', p_action,
            'status', v_new_status,
            'comment', p_comment,
            'version', v_report.version
        )
    );

    RETURN jsonb_build_object(
        'success', true,
        'status', v_new_status,
        'reportId', p_report_id,
        'comment', p_comment
    );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.rpc_review_gathering_place_monthly_report(UUID, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_review_gathering_place_monthly_report(UUID, TEXT, TEXT) TO authenticated;

-- Update rpc_regenerate_gathering_place_monthly_report:
-- Strictly prohibits mutating an already-approved snapshot (must create a new version via parent_report_id).
CREATE OR REPLACE FUNCTION public.rpc_regenerate_gathering_place_monthly_report(
    p_report_id UUID,
    p_expected_visits_per_ya INT,
    p_total_eligible_occurrences INT,
    p_minimum_visit_threshold INT,
    p_filter_criteria JSONB,
    p_leader_snapshot JSONB,
    p_summary_metrics JSONB,
    p_unit_ids UUID[],
    p_items JSONB,
    p_revision_note TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_caller_id UUID := auth.uid();
    v_report RECORD;
    v_new_version INT;
    v_item RECORD;
    v_caller_profile RECORD;
    v_is_admin BOOLEAN;
    v_is_president BOOLEAN;
    v_is_stake_wide BOOLEAN;
    v_new_status TEXT;
    v_unit_id UUID;
    v_signatory_role TEXT;
BEGIN
    IF v_caller_id IS NULL THEN
        RAISE EXCEPTION 'Authentication required.';
    END IF;

    IF NOT public.can_generate_gathering_place_report(v_caller_id) THEN
        RAISE EXCEPTION 'Permission denied.';
    END IF;

    SELECT * INTO v_report
    FROM public.gathering_place_monthly_reports
    WHERE id = p_report_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Report not found.';
    END IF;

    IF v_report.status = 'approved' THEN
        RAISE EXCEPTION 'Approved reports are immutable historical snapshots. Generate a new revised report version instead.';
    END IF;

    SELECT EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = v_caller_id AND role_name = 'system_admin') INTO v_is_admin;
    SELECT public.is_stake_president(v_caller_id) INTO v_is_president;

    IF v_report.generated_by <> v_caller_id AND NOT v_is_admin AND NOT v_is_president THEN
        RAISE EXCEPTION 'Only the report generator, Stake President, or System Administrator can regenerate this report.';
    END IF;

    v_is_stake_wide := public.is_stake_wide_leader(v_caller_id)
        OR public.is_stake_clerk(v_caller_id)
        OR public.is_explicit_stake_ysa_leader(v_caller_id);

    IF NOT v_is_stake_wide THEN
        FOREACH v_unit_id IN ARRAY p_unit_ids
        LOOP
            IF NOT EXISTS (
                SELECT 1
                FROM public.get_user_assigned_units(v_caller_id) uau
                WHERE uau.unit_id = v_unit_id
            ) THEN
                RAISE EXCEPTION 'Permission denied: One or more units fall outside your assigned units.';
            END IF;
        END LOOP;
    END IF;

    v_signatory_role := NULLIF(BTRIM(COALESCE(p_leader_snapshot->>'role', '')), '');
    IF v_signatory_role IS NOT NULL AND v_signatory_role NOT IN ('stake_presidency', 'ysa_leader') THEN
        RAISE EXCEPTION 'Invalid signatory: Only Stake Presidency or Stake YSA Leader can provide Stake YSA Leader Sign-Off.';
    END IF;

    v_new_version := v_report.version + 1;
    v_new_status := CASE WHEN v_is_admin OR v_is_president THEN 'approved' ELSE 'generated_pending_approval' END;

    UPDATE public.gathering_place_monthly_reports
    SET version = v_new_version,
        status = v_new_status,
        expected_visits_per_ya = p_expected_visits_per_ya,
        total_eligible_occurrences = p_total_eligible_occurrences,
        minimum_visit_threshold = p_minimum_visit_threshold,
        filter_criteria = p_filter_criteria,
        leader_snapshot = p_leader_snapshot,
        summary_metrics = p_summary_metrics,
        unit_ids = p_unit_ids,
        signatory_role = v_signatory_role,
        signed_at = timezone('utc'::text, now()),
        approved_by = CASE WHEN v_new_status = 'approved' THEN v_caller_id ELSE NULL END,
        approved_at = CASE WHEN v_new_status = 'approved' THEN timezone('utc'::text, now()) ELSE NULL END,
        approval_note = CASE WHEN v_new_status = 'approved' THEN 'Directly approved upon regeneration.' ELSE NULL END,
        disapproved_by = NULL,
        disapproved_at = NULL,
        disapproval_reason = NULL,
        correction_requested_by = NULL,
        correction_requested_at = NULL,
        correction_comment = NULL,
        updated_at = timezone('utc'::text, now())
    WHERE id = p_report_id;

    DELETE FROM public.gathering_place_monthly_report_items WHERE report_id = p_report_id;

    IF p_items IS NOT NULL AND jsonb_array_length(p_items) > 0 THEN
        FOR v_item IN SELECT * FROM jsonb_to_recordset(p_items) AS x(
            serial_number INT,
            member_id UUID,
            attendee_name TEXT,
            unit_id UUID,
            unit_name TEXT,
            class_group_display TEXT,
            total_visits INT,
            attended_session_ids UUID[]
        )
        LOOP
            IF NOT v_is_stake_wide THEN
                IF v_item.unit_id IS NULL OR NOT EXISTS (
                    SELECT 1
                    FROM public.get_user_assigned_units(v_caller_id) uau
                    WHERE uau.unit_id = v_item.unit_id
                ) THEN
                    RAISE EXCEPTION 'Permission denied: Report item belongs to an unauthorized unit.';
                END IF;
            END IF;

            INSERT INTO public.gathering_place_monthly_report_items (
                report_id,
                serial_number,
                member_id,
                attendee_name,
                unit_id,
                unit_name,
                class_group_display,
                total_visits,
                attended_session_ids
            )
            VALUES (
                p_report_id,
                v_item.serial_number,
                v_item.member_id,
                v_item.attendee_name,
                v_item.unit_id,
                v_item.unit_name,
                v_item.class_group_display,
                v_item.total_visits,
                COALESCE(v_item.attended_session_ids, '{}')
            );
        END LOOP;
    END IF;

    SELECT full_name INTO v_caller_profile FROM public.user_profiles WHERE id = v_caller_id;

    INSERT INTO public.gathering_place_report_history (
        report_id,
        action,
        actor_id,
        actor_role,
        actor_name,
        comment,
        version,
        snapshot_summary
    )
    VALUES (
        p_report_id,
        'regenerated',
        v_caller_id,
        CASE
            WHEN v_is_admin THEN 'system_admin'
            WHEN v_is_president THEN 'stake_president'
            WHEN public.is_stake_clerk(v_caller_id) THEN 'stake_clerk'
            WHEN EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = v_caller_id AND role_name = 'ysa_leader') THEN 'ysa_leader'
            ELSE 'stake_leadership'
        END,
        COALESCE(v_caller_profile.full_name, 'Authorized Leader'),
        COALESCE(p_revision_note, 'Report regenerated with updated parameters and attendance data.'),
        v_new_version,
        p_summary_metrics
    );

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
        'GATHERING_PLACE_REPORT_REGENERATED',
        p_report_id::text,
        'gathering_place_monthly_reports',
        'success',
        jsonb_build_object(
            'version', v_new_version,
            'status', v_new_status,
            'items_count', COALESCE(jsonb_array_length(p_items), 0)
        )
    );

    RETURN jsonb_build_object(
        'success', true,
        'reportId', p_report_id,
        'version', v_new_version,
        'status', v_new_status
    );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.rpc_regenerate_gathering_place_monthly_report(
    UUID, INT, INT, INT, JSONB, JSONB, JSONB, UUID[], JSONB, TEXT
) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_regenerate_gathering_place_monthly_report(
    UUID, INT, INT, INT, JSONB, JSONB, JSONB, UUID[], JSONB, TEXT
) TO authenticated;

COMMIT;
