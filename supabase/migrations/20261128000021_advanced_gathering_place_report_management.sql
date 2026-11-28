-- ============================================================================
-- YSA Attendance Management System (YSA AMS)
-- Stake: Abeokuta Nigeria Obantoko Stake
-- Module: Advanced Gathering Place Monthly Report Management & Versioning
-- Migration: 20261128000021_advanced_gathering_place_report_management.sql
-- Depends On:
--   - 20261116000016_gathering_place_monthly_report_and_approval.sql
--   - 20261116000017_gathering_place_signoff_and_attendance_adjustment.sql
--   - 20261127000018_ysa_leader_reporting_and_unit_serials.sql
-- ============================================================================
-- Purpose:
--   1. Report Management Authorization & Stake President Approval Boundary:
--      - Adds public.can_manage_gathering_place_report(UUID) granting full
--        post-generation management (edit, revise, archive, restore, withdraw,
--        version history) exclusively to active system_admin & stake_presidency.
--      - Preserves public.can_approve_gathering_place_report(UUID) strictly for
--        active system_admin or verified Stake President (is_stake_president = TRUE).
--        Stake Presidency counselors gain management privileges without gaining
--        Stake President approval privileges.
--   2. Non-Destructive Lifecycle Extensions (Archive, Restore, Withdraw, Revisions):
--      - Extends gathering_place_monthly_reports status constraint with 'withdrawn'.
--      - Adds previous_status, archive/restore/withdrawal audit columns,
--        revision_reason, last_modified_by, and unresolved_duplicate_warning.
--      - Protects approved, archived, and withdrawn historical snapshots and
--        their participant items from deletion or in-place content mutation.
--      - Makes gathering_place_report_history strictly append-only.
--   3. Authoritative Attendance Verification:
--      - Validates every participant item's total_visits and attended_session_ids
--        against authoritative attendance_records / session_visitors so totals
--        cannot be manually forged without backing attendance records.
--   4. Controlled Lifecycle & Version Chain RPCs:
--      - Updates rpc_create_gathering_place_monthly_report (15 args, backward-safe).
--      - Adds rpc_edit_gathering_place_monthly_report (creates new pending version
--        via parent_report_id when revising an approved report; never overwrites).
--      - Adds rpc_archive_gathering_place_monthly_report.
--      - Adds rpc_restore_gathering_place_monthly_report.
--      - Adds rpc_withdraw_gathering_place_monthly_report.
--      - Adds rpc_get_gathering_place_report_version_chain.
--      - Hardens rpc_review_gathering_place_monthly_report against archived/withdrawn.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- PART 1: EXTEND REPORT SCHEMA & CONSTRAINTS (IDEMPOTENT, FORWARD-ONLY)
-- ----------------------------------------------------------------------------

DO $$
DECLARE
    v_con RECORD;
BEGIN
    FOR v_con IN
        SELECT conname
        FROM pg_constraint
        WHERE conrelid = 'public.gathering_place_monthly_reports'::regclass
          AND contype = 'c'
          AND pg_get_constraintdef(oid) ILIKE '%status%'
          AND conname NOT ILIKE '%previous_status%'
    LOOP
        EXECUTE format(
            'ALTER TABLE public.gathering_place_monthly_reports DROP CONSTRAINT IF EXISTS %I',
            v_con.conname
        );
    END LOOP;
END $$;

ALTER TABLE public.gathering_place_monthly_reports
ADD CONSTRAINT gathering_place_monthly_reports_status_check
CHECK (
    status IN (
        'draft',
        'generated_pending_approval',
        'correction_requested',
        'approved',
        'disapproved',
        'archived',
        'withdrawn'
    )
);

ALTER TABLE public.gathering_place_monthly_reports
ADD COLUMN IF NOT EXISTS previous_status TEXT DEFAULT NULL,
ADD COLUMN IF NOT EXISTS archived_by UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ DEFAULT NULL,
ADD COLUMN IF NOT EXISTS archive_reason TEXT DEFAULT NULL,
ADD COLUMN IF NOT EXISTS restored_by UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
ADD COLUMN IF NOT EXISTS restored_at TIMESTAMPTZ DEFAULT NULL,
ADD COLUMN IF NOT EXISTS restore_reason TEXT DEFAULT NULL,
ADD COLUMN IF NOT EXISTS withdrawn_by UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
ADD COLUMN IF NOT EXISTS withdrawn_by_role TEXT DEFAULT NULL,
ADD COLUMN IF NOT EXISTS withdrawn_at TIMESTAMPTZ DEFAULT NULL,
ADD COLUMN IF NOT EXISTS withdrawal_reason TEXT DEFAULT NULL,
ADD COLUMN IF NOT EXISTS revision_reason TEXT DEFAULT NULL,
ADD COLUMN IF NOT EXISTS last_modified_by UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
ADD COLUMN IF NOT EXISTS unresolved_duplicate_warning JSONB DEFAULT NULL;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conrelid = 'public.gathering_place_monthly_reports'::regclass
          AND conname = 'gathering_place_monthly_reports_previous_status_check'
    ) THEN
        ALTER TABLE public.gathering_place_monthly_reports
        ADD CONSTRAINT gathering_place_monthly_reports_previous_status_check
        CHECK (
            previous_status IS NULL
            OR previous_status IN (
                'draft',
                'generated_pending_approval',
                'correction_requested',
                'approved',
                'disapproved',
                'archived'
            )
        );
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_gp_reports_status_period
ON public.gathering_place_monthly_reports(status, reporting_year, reporting_month);

CREATE INDEX IF NOT EXISTS idx_gp_reports_archived_at
ON public.gathering_place_monthly_reports(archived_at)
WHERE archived_at IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_gp_reports_withdrawn_at
ON public.gathering_place_monthly_reports(withdrawn_at)
WHERE withdrawn_at IS NOT NULL;

-- ----------------------------------------------------------------------------
-- PART 2: REPORT MANAGEMENT AUTHORIZATION HELPER
-- ----------------------------------------------------------------------------

-- Strictly system_admin and stake_presidency (active profiles only).
-- Does NOT grant Stake President approval rights to counselors.
CREATE OR REPLACE FUNCTION public.can_manage_gathering_place_report(p_user_id UUID)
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
          AND ur.role_name IN ('system_admin', 'stake_presidency')
    );
$$;

REVOKE EXECUTE ON FUNCTION public.can_manage_gathering_place_report(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.can_manage_gathering_place_report(UUID) TO authenticated;

-- Reaffirm approval boundary: strictly active system_admin or verified Stake President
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
-- PART 3: HARDENED IMMUTABILITY & APPEND-ONLY HISTORY TRIGGERS
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.fn_protect_approved_gathering_place_report()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        IF OLD.status IN ('approved', 'archived', 'withdrawn') OR OLD.approved_at IS NOT NULL THEN
            RAISE EXCEPTION 'Historical Gathering Place monthly reports (approved, archived, or withdrawn) are immutable and cannot be physically deleted.';
        END IF;
        RETURN OLD;
    END IF;

    IF TG_OP = 'UPDATE' AND (
        OLD.status = 'approved'
        OR (OLD.status IN ('archived', 'withdrawn') AND OLD.approved_at IS NOT NULL)
    ) THEN
        -- Permitted controlled status transitions without mutating historical snapshot content:
        --   approved -> approved (revision flag touch), archived, withdrawn
        --   archived -> withdrawn, or restored to previous_status
        --   withdrawn -> restored to previous_status
        IF NEW.status IS DISTINCT FROM OLD.status THEN
            IF OLD.status = 'approved' AND NEW.status NOT IN ('archived', 'withdrawn') THEN
                RAISE EXCEPTION 'Approved Gathering Place monthly reports are immutable historical snapshots. Create a new revised report version instead.';
            END IF;

            IF OLD.status = 'archived'
               AND NEW.status <> 'withdrawn'
               AND NEW.status IS DISTINCT FROM COALESCE(OLD.previous_status, 'approved')
            THEN
                RAISE EXCEPTION 'Archived reports may only be withdrawn or restored to their prior status.';
            END IF;

            IF OLD.status = 'withdrawn'
               AND NEW.status IS DISTINCT FROM COALESCE(OLD.previous_status, 'approved')
            THEN
                RAISE EXCEPTION 'Withdrawn reports may only be restored to their prior status.';
            END IF;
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
    v_report RECORD;
BEGIN
    v_target_report_id := CASE WHEN TG_OP = 'DELETE' THEN OLD.report_id ELSE NEW.report_id END;

    SELECT status, approved_at INTO v_report
    FROM public.gathering_place_monthly_reports
    WHERE id = v_target_report_id;

    IF FOUND AND (
        v_report.status IN ('approved', 'archived', 'withdrawn')
        OR v_report.approved_at IS NOT NULL
    ) THEN
        RAISE EXCEPTION 'Participant rows of an approved, archived, or withdrawn Gathering Place monthly report are immutable.';
    END IF;

    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_approved_report_items ON public.gathering_place_monthly_report_items;
CREATE TRIGGER trg_protect_approved_report_items
BEFORE INSERT OR UPDATE OR DELETE ON public.gathering_place_monthly_report_items
FOR EACH ROW
EXECUTE FUNCTION public.fn_protect_approved_report_items();

CREATE OR REPLACE FUNCTION public.fn_protect_gp_report_history()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    RAISE EXCEPTION 'Gathering Place report history entries are strictly append-only and cannot be modified or deleted.';
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_gp_report_history ON public.gathering_place_report_history;
CREATE TRIGGER trg_protect_gp_report_history
BEFORE UPDATE OR DELETE ON public.gathering_place_report_history
FOR EACH ROW
EXECUTE FUNCTION public.fn_protect_gp_report_history();

-- ----------------------------------------------------------------------------
-- PART 4: LEAST-PRIVILEGE RLS POLICIES FOR ARCHIVED & WITHDRAWN ISOLATION
-- ----------------------------------------------------------------------------

REVOKE ALL ON TABLE public.gathering_place_monthly_reports FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.gathering_place_monthly_reports TO authenticated;

REVOKE ALL ON TABLE public.gathering_place_monthly_report_items FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.gathering_place_monthly_report_items TO authenticated;

REVOKE ALL ON TABLE public.gathering_place_report_history FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.gathering_place_report_history TO authenticated;

REVOKE ALL ON TABLE public.stake_leader_signatures FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.stake_leader_signatures TO authenticated;

DROP POLICY IF EXISTS policy_gp_monthly_reports_select ON public.gathering_place_monthly_reports;
CREATE POLICY policy_gp_monthly_reports_select
ON public.gathering_place_monthly_reports
FOR SELECT
TO authenticated
USING (
    public.can_manage_gathering_place_report(auth.uid())
    OR (
        status <> 'withdrawn'
        AND (
            public.is_stake_clerk(auth.uid())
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

DROP POLICY IF EXISTS policy_gp_report_items_select ON public.gathering_place_monthly_report_items;
CREATE POLICY policy_gp_report_items_select
ON public.gathering_place_monthly_report_items
FOR SELECT
TO authenticated
USING (
    public.can_manage_gathering_place_report(auth.uid())
    OR (
        EXISTS (
            SELECT 1
            FROM public.gathering_place_monthly_reports r
            WHERE r.id = gathering_place_monthly_report_items.report_id
              AND r.status <> 'withdrawn'
        )
        AND (
            public.is_stake_clerk(auth.uid())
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

DROP POLICY IF EXISTS policy_gp_report_history_select ON public.gathering_place_report_history;
CREATE POLICY policy_gp_report_history_select
ON public.gathering_place_report_history
FOR SELECT
TO authenticated
USING (
    public.can_manage_gathering_place_report(auth.uid())
    OR (
        public.can_generate_gathering_place_report(auth.uid())
        AND EXISTS (
            SELECT 1
            FROM public.gathering_place_monthly_reports r
            WHERE r.id = gathering_place_report_history.report_id
              AND r.status <> 'withdrawn'
              AND (
                  public.is_stake_clerk(auth.uid())
                  OR public.is_explicit_stake_ysa_leader(auth.uid())
                  OR r.generated_by = auth.uid()
                  OR EXISTS (
                      SELECT 1
                      FROM public.get_user_assigned_units(auth.uid()) uau
                      WHERE uau.unit_id = ANY(r.unit_ids)
                  )
              )
        )
    )
);

-- ----------------------------------------------------------------------------
-- PART 5: AUTHORITATIVE ATTENDANCE VERIFICATION HELPER
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.fn_verify_gp_report_items_against_attendance(
    p_reporting_year INT,
    p_reporting_month INT,
    p_items JSONB
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_item RECORD;
    v_distinct_session_ids UUID[];
    v_distinct_count INT;
    v_sid UUID;
    v_session RECORD;
    v_has_valid_member_att BOOLEAN;
    v_has_valid_visitor_att BOOLEAN;
BEGIN
    IF p_items IS NULL OR jsonb_array_length(p_items) = 0 THEN
        RETURN;
    END IF;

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
        IF COALESCE(v_item.total_visits, 0) <= 0 THEN
            RAISE EXCEPTION 'Participant "%" must have at least 1 validated attendance visit.',
                COALESCE(v_item.attendee_name, 'Participant');
        END IF;

        SELECT COALESCE(array_agg(DISTINCT s_id), '{}')
        INTO v_distinct_session_ids
        FROM unnest(COALESCE(v_item.attended_session_ids, '{}')) AS s_id
        WHERE s_id IS NOT NULL;

        v_distinct_count := COALESCE(array_length(v_distinct_session_ids, 1), 0);

        IF v_distinct_count <> v_item.total_visits THEN
            RAISE EXCEPTION 'Manual alteration of attendance totals without authoritative attendance records is prohibited (% visits claimed vs % distinct validated sessions for "%").',
                v_item.total_visits, v_distinct_count, COALESCE(v_item.attendee_name, 'Participant');
        END IF;

        FOREACH v_sid IN ARRAY v_distinct_session_ids
        LOOP
            SELECT id, status, cancelled_at, session_date
            INTO v_session
            FROM public.activity_sessions
            WHERE id = v_sid;

            IF NOT FOUND OR v_session.status = 'cancelled' OR v_session.cancelled_at IS NOT NULL THEN
                RAISE EXCEPTION 'Authoritative verification failed: session % does not exist or is cancelled.', v_sid;
            END IF;

            IF EXTRACT(YEAR FROM v_session.session_date)::INT <> p_reporting_year
               OR EXTRACT(MONTH FROM v_session.session_date)::INT <> p_reporting_month
            THEN
                RAISE EXCEPTION 'Authoritative verification failed: session % (%) falls outside %-% reporting period.',
                    v_sid, v_session.session_date, p_reporting_year, p_reporting_month;
            END IF;

            IF v_item.member_id IS NOT NULL THEN
                SELECT EXISTS (
                    SELECT 1
                    FROM public.attendance_records ar
                    WHERE ar.session_id = v_sid
                      AND ar.member_id = v_item.member_id
                      AND ar.is_voided = FALSE
                ) INTO v_has_valid_member_att;

                IF NOT v_has_valid_member_att THEN
                    RAISE EXCEPTION 'Manual alteration of attendance totals without authoritative attendance records is prohibited: no active attendance record found for "%" in session %.',
                        COALESCE(v_item.attendee_name, v_item.member_id::TEXT), v_sid;
                END IF;
            ELSE
                SELECT EXISTS (
                    SELECT 1
                    FROM public.session_visitors sv
                    WHERE sv.session_id = v_sid
                      AND sv.is_voided = FALSE
                      AND lower(btrim(sv.full_name)) = lower(btrim(COALESCE(v_item.attendee_name, '')))
                ) INTO v_has_valid_visitor_att;

                IF NOT v_has_valid_visitor_att THEN
                    RAISE EXCEPTION 'Manual alteration of attendance totals without authoritative visitor attendance records is prohibited: no active visitor record found for "%" in session %.',
                        COALESCE(v_item.attendee_name, 'Visitor'), v_sid;
                END IF;
            END IF;
        END LOOP;
    END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public.fn_verify_gp_report_items_against_attendance(INT, INT, JSONB) FROM PUBLIC, anon, authenticated;

-- ----------------------------------------------------------------------------
-- PART 6: HARDENED CREATE, EDIT/REVISE, ARCHIVE, RESTORE, WITHDRAW & HISTORY RPCS
-- ----------------------------------------------------------------------------

DROP FUNCTION IF EXISTS public.rpc_create_gathering_place_monthly_report(
    TEXT, INT, INT, TEXT, INT, INT, INT, JSONB, JSONB, JSONB, UUID[], JSONB, UUID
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
    p_parent_report_id UUID DEFAULT NULL,
    p_revision_reason TEXT DEFAULT NULL,
    p_unresolved_duplicate_warning JSONB DEFAULT NULL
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
    v_clean_title TEXT;
BEGIN
    IF v_caller_id IS NULL THEN
        RAISE EXCEPTION 'Authentication required.';
    END IF;

    IF NOT public.can_generate_gathering_place_report(v_caller_id) THEN
        RAISE EXCEPTION 'Permission denied. Only authorized System Administrator, Stake Presidency, Stake Clerk, or Stake/Unit YSA Leader may generate reports.';
    END IF;

    v_clean_title := NULLIF(btrim(COALESCE(p_report_title, '')), '');
    IF v_clean_title IS NULL THEN
        RAISE EXCEPTION 'Report title is required.';
    END IF;

    IF p_unit_ids IS NULL OR COALESCE(array_length(p_unit_ids, 1), 0) = 0 THEN
        RAISE EXCEPTION 'At least one unit must be selected to generate a report.';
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
                RAISE EXCEPTION 'Permission denied: You are not authorized to generate reports for one or more selected units.';
            END IF;
        END LOOP;
    END IF;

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

    IF p_parent_report_id IS NOT NULL THEN
        SELECT * INTO v_parent_report
        FROM public.gathering_place_monthly_reports
        WHERE id = p_parent_report_id;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Parent report for revision (%) was not found.', p_parent_report_id;
        END IF;

        v_version := COALESCE(v_parent_report.version, 1) + 1;
    END IF;

    PERFORM public.fn_verify_gp_report_items_against_attendance(
        p_reporting_year,
        p_reporting_month,
        p_items
    );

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
        signed_at,
        revision_reason,
        last_modified_by,
        unresolved_duplicate_warning
    )
    VALUES (
        v_clean_title,
        p_reporting_year,
        p_reporting_month,
        p_month_name,
        'generated_pending_approval',
        v_version,
        p_parent_report_id,
        p_expected_visits_per_ya,
        p_total_eligible_occurrences,
        p_minimum_visit_threshold,
        COALESCE(p_filter_criteria, '{}'::jsonb),
        COALESCE(p_leader_snapshot, '{}'::jsonb),
        COALESCE(p_summary_metrics, '{}'::jsonb),
        p_unit_ids,
        v_caller_id,
        timezone('utc'::text, now()),
        NULL,
        NULL,
        NULL,
        v_signatory_role,
        v_signed_at,
        NULLIF(btrim(COALESCE(p_revision_reason, '')), ''),
        v_caller_id,
        p_unresolved_duplicate_warning
    )
    RETURNING id INTO v_report_id;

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

    IF v_initial_status = 'approved' THEN
        UPDATE public.gathering_place_monthly_reports
        SET status = 'approved',
            approved_by = v_caller_id,
            approved_at = timezone('utc'::text, now()),
            approval_note = 'Directly approved upon generation by authorized executive.',
            updated_at = timezone('utc'::text, now())
        WHERE id = v_report_id;
    END IF;

    IF v_initial_status = 'approved' AND p_parent_report_id IS NOT NULL THEN
        UPDATE public.gathering_place_monthly_reports
        SET has_pending_revision = FALSE,
            revision_trigger_reason = 'Superseded by approved version v' || v_version,
            updated_at = timezone('utc'::text, now())
        WHERE id = p_parent_report_id
          AND status = 'approved';
    END IF;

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
            WHEN EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = v_caller_id AND role_name = 'stake_presidency') THEN 'stake_presidency_counselor'
            WHEN public.is_stake_clerk(v_caller_id) THEN 'stake_clerk'
            WHEN EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = v_caller_id AND role_name = 'ysa_leader') THEN 'ysa_leader'
            ELSE 'stake_leadership'
        END,
        COALESCE(v_caller_profile.full_name, 'Authorized Leader'),
        COALESCE(
            NULLIF(btrim(COALESCE(p_revision_reason, '')), ''),
            CASE
                WHEN v_initial_status = 'approved' THEN 'Report generated and directly approved.'
                ELSE 'Report generated and submitted for Stake President approval.'
            END
        ),
        v_version,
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
        'GATHERING_PLACE_REPORT_CREATED',
        v_report_id::text,
        'gathering_place_monthly_reports',
        'success',
        jsonb_build_object(
            'title', v_clean_title,
            'status', v_initial_status,
            'version', v_version,
            'parent_report_id', p_parent_report_id,
            'revision_reason', NULLIF(btrim(COALESCE(p_revision_reason, '')), ''),
            'unresolved_duplicate_warning', p_unresolved_duplicate_warning,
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
    TEXT, INT, INT, TEXT, INT, INT, INT, JSONB, JSONB, JSONB, UUID[], JSONB, UUID, TEXT, JSONB
) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_create_gathering_place_monthly_report(
    TEXT, INT, INT, TEXT, INT, INT, INT, JSONB, JSONB, JSONB, UUID[], JSONB, UUID, TEXT, JSONB
) TO authenticated;

-- 6B. RPC: Review Report (Enforces non-archived, non-withdrawn, and Stake President boundary)
CREATE OR REPLACE FUNCTION public.rpc_review_gathering_place_monthly_report(
    p_report_id UUID,
    p_action TEXT,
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
        RAISE EXCEPTION 'Permission denied. Only the Stake President or System Administrator can review or approve reports.';
    END IF;

    SELECT * INTO v_report
    FROM public.gathering_place_monthly_reports
    WHERE id = p_report_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Report not found.';
    END IF;

    IF v_report.status IN ('archived', 'withdrawn') THEN
        RAISE EXCEPTION 'Archived or withdrawn reports cannot be reviewed directly. Restore the report first.';
    END IF;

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
            last_modified_by = v_caller_id,
            updated_at = timezone('utc'::text, now())
        WHERE id = p_report_id;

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
            last_modified_by = v_caller_id,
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
            last_modified_by = v_caller_id,
            updated_at = timezone('utc'::text, now())
        WHERE id = p_report_id;

    ELSE
        RAISE EXCEPTION 'Invalid review action "%". Must be approve, disapprove, or request_correction.', p_action;
    END IF;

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

-- 6C. RPC: Edit Report / Revise Approved Report as New Version
CREATE OR REPLACE FUNCTION public.rpc_edit_gathering_place_monthly_report(
    p_report_id UUID,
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
    p_revision_reason TEXT,
    p_unresolved_duplicate_warning JSONB DEFAULT NULL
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
    v_actor_role TEXT;
    v_clean_title TEXT;
    v_clean_reason TEXT;
    v_signatory_role TEXT;
    v_signatory_id_raw TEXT;
    v_signatory_id UUID;
    v_next_version INT;
    v_new_report_id UUID;
    v_new_status TEXT;
    v_item RECORD;
    v_chain_root_id UUID;
BEGIN
    IF v_caller_id IS NULL THEN
        RAISE EXCEPTION 'Authentication required.';
    END IF;

    IF NOT public.can_manage_gathering_place_report(v_caller_id) THEN
        RAISE EXCEPTION 'Permission denied. Only System Administrators or Stake Presidency may edit or revise reports.';
    END IF;

    v_clean_title := NULLIF(btrim(COALESCE(p_report_title, '')), '');
    IF v_clean_title IS NULL OR char_length(v_clean_title) < 3 THEN
        RAISE EXCEPTION 'A valid report title (minimum 3 characters) is required.';
    END IF;

    v_clean_reason := NULLIF(btrim(COALESCE(p_revision_reason, '')), '');
    IF v_clean_reason IS NULL OR char_length(v_clean_reason) < 5 THEN
        RAISE EXCEPTION 'A mandatory reason for modification or revision (minimum 5 characters) is required.';
    END IF;

    IF p_unit_ids IS NULL OR COALESCE(array_length(p_unit_ids, 1), 0) = 0 THEN
        RAISE EXCEPTION 'At least one unit must be included in the report.';
    END IF;

    SELECT * INTO v_report
    FROM public.gathering_place_monthly_reports
    WHERE id = p_report_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Target report (%) not found.', p_report_id;
    END IF;

    IF v_report.status IN ('archived', 'withdrawn') THEN
        RAISE EXCEPTION 'Archived or withdrawn reports cannot be edited directly. Restore the report before editing or creating a revision.';
    END IF;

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

    -- Enforce authoritative attendance records & approved adjustments (never allow manual total inflation)
    PERFORM public.fn_verify_gp_report_items_against_attendance(
        p_reporting_year,
        p_reporting_month,
        p_items
    );

    SELECT full_name INTO v_caller_profile
    FROM public.user_profiles
    WHERE id = v_caller_id;

    IF EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = v_caller_id AND role_name = 'system_admin') THEN
        v_actor_role := 'system_admin';
    ELSIF public.is_stake_president(v_caller_id) THEN
        v_actor_role := 'stake_president';
    ELSE
        v_actor_role := 'stake_presidency_counselor';
    END IF;

    -- Case A: Target report is APPROVED -> IMMUTABLE! Create a new version linked via parent_report_id
    -- and submit through the existing approval workflow (generated_pending_approval).
    IF v_report.status = 'approved' THEN
        WITH RECURSIVE ancestors AS (
            SELECT id, parent_report_id
            FROM public.gathering_place_monthly_reports
            WHERE id = p_report_id
            UNION ALL
            SELECT r.id, r.parent_report_id
            FROM public.gathering_place_monthly_reports r
            JOIN ancestors a ON r.id = a.parent_report_id
        ),
        root_node AS (
            SELECT id FROM ancestors WHERE parent_report_id IS NULL LIMIT 1
        ),
        descendants AS (
            SELECT r.id, r.version
            FROM public.gathering_place_monthly_reports r
            WHERE r.id = COALESCE((SELECT id FROM root_node), p_report_id)
            UNION ALL
            SELECT child.id, child.version
            FROM public.gathering_place_monthly_reports child
            JOIN descendants d ON child.parent_report_id = d.id
        )
        SELECT COALESCE(MAX(version), v_report.version) + 1
        INTO v_next_version
        FROM descendants;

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
            signatory_role,
            signed_at,
            revision_reason,
            last_modified_by,
            unresolved_duplicate_warning
        )
        VALUES (
            v_clean_title,
            p_reporting_year,
            p_reporting_month,
            p_month_name,
            'generated_pending_approval',
            v_next_version,
            p_report_id,
            p_expected_visits_per_ya,
            p_total_eligible_occurrences,
            p_minimum_visit_threshold,
            COALESCE(p_filter_criteria, '{}'::jsonb),
            COALESCE(p_leader_snapshot, '{}'::jsonb),
            COALESCE(p_summary_metrics, '{}'::jsonb),
            p_unit_ids,
            v_caller_id,
            timezone('utc'::text, now()),
            v_signatory_role,
            timezone('utc'::text, now()),
            v_clean_reason,
            v_caller_id,
            p_unresolved_duplicate_warning
        )
        RETURNING id INTO v_new_report_id;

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
                    v_new_report_id,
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

        -- Flag parent approved report with pending revision notice (snapshot remains untouched)
        UPDATE public.gathering_place_monthly_reports
        SET has_pending_revision = TRUE,
            revision_trigger_reason = 'Revision v' || v_next_version || ' created on ' || (timezone('Africa/Lagos', now()))::date || ': ' || v_clean_reason,
            updated_at = timezone('utc'::text, now())
        WHERE id = p_report_id;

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
            v_new_report_id,
            'revised_from_approved',
            v_caller_id,
            v_actor_role,
            COALESCE(v_caller_profile.full_name, 'Authorized Leader'),
            v_clean_reason,
            v_next_version,
            jsonb_build_object(
                'parent_report_id', p_report_id,
                'parent_version', v_report.version,
                'summary_metrics', p_summary_metrics
            )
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
            'GATHERING_PLACE_REPORT_REVISED',
            v_new_report_id::text,
            'gathering_place_monthly_reports',
            'success',
            jsonb_build_object(
                'parent_report_id', p_report_id,
                'previous_version', v_report.version,
                'new_version', v_next_version,
                'new_status', 'generated_pending_approval',
                'reason', v_clean_reason,
                'actor_role', v_actor_role
            )
        );

        RETURN jsonb_build_object(
            'success', TRUE,
            'mode', 'new_version',
            'reportId', v_new_report_id,
            'parentReportId', p_report_id,
            'version', v_next_version,
            'status', 'generated_pending_approval'
        );
    END IF;

    -- Case B: Draft, Pending, Correction Requested, or Disapproved -> update in place with history
    v_new_status := CASE
        WHEN v_report.status = 'draft' THEN 'draft'
        ELSE 'generated_pending_approval'
    END;

    UPDATE public.gathering_place_monthly_reports
    SET report_title = v_clean_title,
        reporting_year = p_reporting_year,
        reporting_month = p_reporting_month,
        month_name = p_month_name,
        status = v_new_status,
        expected_visits_per_ya = p_expected_visits_per_ya,
        total_eligible_occurrences = p_total_eligible_occurrences,
        minimum_visit_threshold = p_minimum_visit_threshold,
        filter_criteria = COALESCE(p_filter_criteria, '{}'::jsonb),
        leader_snapshot = COALESCE(p_leader_snapshot, '{}'::jsonb),
        summary_metrics = COALESCE(p_summary_metrics, '{}'::jsonb),
        unit_ids = p_unit_ids,
        signatory_role = v_signatory_role,
        signed_at = timezone('utc'::text, now()),
        disapproved_by = NULL,
        disapproved_at = NULL,
        disapproval_reason = NULL,
        correction_requested_by = NULL,
        correction_requested_at = NULL,
        correction_comment = NULL,
        revision_reason = v_clean_reason,
        last_modified_by = v_caller_id,
        unresolved_duplicate_warning = p_unresolved_duplicate_warning,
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
        'edited',
        v_caller_id,
        v_actor_role,
        COALESCE(v_caller_profile.full_name, 'Authorized Leader'),
        v_clean_reason,
        v_report.version,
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
        'GATHERING_PLACE_REPORT_EDITED',
        p_report_id::text,
        'gathering_place_monthly_reports',
        'success',
        jsonb_build_object(
            'report_id', p_report_id,
            'previous_status', v_report.status,
            'new_status', v_new_status,
            'version', v_report.version,
            'reason', v_clean_reason,
            'actor_role', v_actor_role
        )
    );

    RETURN jsonb_build_object(
        'success', TRUE,
        'mode', 'updated_in_place',
        'reportId', p_report_id,
        'parentReportId', v_report.parent_report_id,
        'version', v_report.version,
        'status', v_new_status
    );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.rpc_edit_gathering_place_monthly_report(
    UUID, TEXT, INT, INT, TEXT, INT, INT, INT, JSONB, JSONB, JSONB, UUID[], JSONB, TEXT, JSONB
) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_edit_gathering_place_monthly_report(
    UUID, TEXT, INT, INT, TEXT, INT, INT, INT, JSONB, JSONB, JSONB, UUID[], JSONB, TEXT, JSONB
) TO authenticated;

-- 6D. RPC: Archive Report (Preserves full document, items, signatures & history)
CREATE OR REPLACE FUNCTION public.rpc_archive_gathering_place_monthly_report(
    p_report_id UUID,
    p_reason TEXT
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
    v_actor_role TEXT;
    v_clean_reason TEXT;
    v_now TIMESTAMPTZ := timezone('utc'::text, now());
BEGIN
    IF v_caller_id IS NULL THEN
        RAISE EXCEPTION 'Authentication required.';
    END IF;

    IF NOT public.can_manage_gathering_place_report(v_caller_id) THEN
        RAISE EXCEPTION 'Permission denied. Only System Administrators or Stake Presidency may archive reports.';
    END IF;

    v_clean_reason := NULLIF(btrim(COALESCE(p_reason, '')), '');
    IF v_clean_reason IS NULL OR char_length(v_clean_reason) < 5 THEN
        RAISE EXCEPTION 'A mandatory reason (minimum 5 characters) is required to archive a report.';
    END IF;

    SELECT * INTO v_report
    FROM public.gathering_place_monthly_reports
    WHERE id = p_report_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Report not found.';
    END IF;

    IF v_report.status = 'archived' THEN
        RAISE EXCEPTION 'This report is already archived.';
    END IF;

    IF v_report.status = 'withdrawn' THEN
        RAISE EXCEPTION 'Withdrawn reports cannot be archived directly. Restore the report first if needed.';
    END IF;

    SELECT full_name INTO v_caller_profile FROM public.user_profiles WHERE id = v_caller_id;

    IF EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = v_caller_id AND role_name = 'system_admin') THEN
        v_actor_role := 'system_admin';
    ELSIF public.is_stake_president(v_caller_id) THEN
        v_actor_role := 'stake_president';
    ELSE
        v_actor_role := 'stake_presidency_counselor';
    END IF;

    UPDATE public.gathering_place_monthly_reports
    SET previous_status = v_report.status,
        status = 'archived',
        archived_by = v_caller_id,
        archived_at = v_now,
        archive_reason = v_clean_reason,
        last_modified_by = v_caller_id,
        updated_at = v_now
    WHERE id = p_report_id;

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
        'archived',
        v_caller_id,
        v_actor_role,
        COALESCE(v_caller_profile.full_name, 'Authorized Leader'),
        v_clean_reason,
        v_report.version,
        jsonb_build_object('previous_status', v_report.status)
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
        'GATHERING_PLACE_REPORT_ARCHIVED',
        p_report_id::text,
        'gathering_place_monthly_reports',
        'success',
        jsonb_build_object(
            'previous_status', v_report.status,
            'version', v_report.version,
            'reason', v_clean_reason,
            'actor_role', v_actor_role
        )
    );

    RETURN jsonb_build_object(
        'success', TRUE,
        'reportId', p_report_id,
        'status', 'archived',
        'previousStatus', v_report.status,
        'archivedAt', v_now
    );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.rpc_archive_gathering_place_monthly_report(UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_archive_gathering_place_monthly_report(UUID, TEXT) TO authenticated;

-- 6E. RPC: Restore Archived or Withdrawn Report
CREATE OR REPLACE FUNCTION public.rpc_restore_gathering_place_monthly_report(
    p_report_id UUID,
    p_reason TEXT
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
    v_actor_role TEXT;
    v_clean_reason TEXT;
    v_restored_status TEXT;
    v_now TIMESTAMPTZ := timezone('utc'::text, now());
BEGIN
    IF v_caller_id IS NULL THEN
        RAISE EXCEPTION 'Authentication required.';
    END IF;

    IF NOT public.can_manage_gathering_place_report(v_caller_id) THEN
        RAISE EXCEPTION 'Permission denied. Only System Administrators or Stake Presidency may restore reports.';
    END IF;

    v_clean_reason := NULLIF(btrim(COALESCE(p_reason, '')), '');
    IF v_clean_reason IS NULL OR char_length(v_clean_reason) < 5 THEN
        RAISE EXCEPTION 'A mandatory reason (minimum 5 characters) is required to restore a report.';
    END IF;

    SELECT * INTO v_report
    FROM public.gathering_place_monthly_reports
    WHERE id = p_report_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Report not found.';
    END IF;

    IF v_report.status NOT IN ('archived', 'withdrawn') THEN
        RAISE EXCEPTION 'Only archived or withdrawn reports can be restored.';
    END IF;

    v_restored_status := COALESCE(
        v_report.previous_status,
        CASE WHEN v_report.approved_at IS NOT NULL THEN 'approved' ELSE 'generated_pending_approval' END
    );

    SELECT full_name INTO v_caller_profile FROM public.user_profiles WHERE id = v_caller_id;

    IF EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = v_caller_id AND role_name = 'system_admin') THEN
        v_actor_role := 'system_admin';
    ELSIF public.is_stake_president(v_caller_id) THEN
        v_actor_role := 'stake_president';
    ELSE
        v_actor_role := 'stake_presidency_counselor';
    END IF;

    UPDATE public.gathering_place_monthly_reports
    SET status = v_restored_status,
        restored_by = v_caller_id,
        restored_at = v_now,
        restore_reason = v_clean_reason,
        last_modified_by = v_caller_id,
        updated_at = v_now
    WHERE id = p_report_id;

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
        'restored',
        v_caller_id,
        v_actor_role,
        COALESCE(v_caller_profile.full_name, 'Authorized Leader'),
        v_clean_reason,
        v_report.version,
        jsonb_build_object(
            'from_status', v_report.status,
            'restored_status', v_restored_status
        )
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
        'GATHERING_PLACE_REPORT_RESTORED',
        p_report_id::text,
        'gathering_place_monthly_reports',
        'success',
        jsonb_build_object(
            'from_status', v_report.status,
            'restored_status', v_restored_status,
            'version', v_report.version,
            'reason', v_clean_reason,
            'actor_role', v_actor_role
        )
    );

    RETURN jsonb_build_object(
        'success', TRUE,
        'reportId', p_report_id,
        'status', v_restored_status,
        'restoredAt', v_now
    );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.rpc_restore_gathering_place_monthly_report(UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_restore_gathering_place_monthly_report(UUID, TEXT) TO authenticated;

-- 6F. RPC: Reversible Controlled Withdrawal (Soft-Delete)
CREATE OR REPLACE FUNCTION public.rpc_withdraw_gathering_place_monthly_report(
    p_report_id UUID,
    p_reason TEXT,
    p_confirmed BOOLEAN DEFAULT FALSE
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
    v_actor_role TEXT;
    v_clean_reason TEXT;
    v_preserved_prev_status TEXT;
    v_now TIMESTAMPTZ := timezone('utc'::text, now());
BEGIN
    IF v_caller_id IS NULL THEN
        RAISE EXCEPTION 'Authentication required.';
    END IF;

    IF NOT public.can_manage_gathering_place_report(v_caller_id) THEN
        RAISE EXCEPTION 'Permission denied. Only System Administrators or Stake Presidency may withdraw reports.';
    END IF;

    IF p_confirmed IS NOT TRUE THEN
        RAISE EXCEPTION 'Explicit confirmation is required before withdrawing a Gathering Place monthly report.';
    END IF;

    v_clean_reason := NULLIF(btrim(COALESCE(p_reason, '')), '');
    IF v_clean_reason IS NULL OR char_length(v_clean_reason) < 5 THEN
        RAISE EXCEPTION 'A mandatory withdrawal reason (minimum 5 characters) is required.';
    END IF;

    SELECT * INTO v_report
    FROM public.gathering_place_monthly_reports
    WHERE id = p_report_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Report not found.';
    END IF;

    IF v_report.status = 'withdrawn' THEN
        RAISE EXCEPTION 'This report has already been withdrawn.';
    END IF;

    v_preserved_prev_status := CASE
        WHEN v_report.status = 'archived' AND v_report.previous_status IS NOT NULL THEN v_report.previous_status
        ELSE v_report.status
    END;

    SELECT full_name INTO v_caller_profile FROM public.user_profiles WHERE id = v_caller_id;

    IF EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = v_caller_id AND role_name = 'system_admin') THEN
        v_actor_role := 'system_admin';
    ELSIF public.is_stake_president(v_caller_id) THEN
        v_actor_role := 'stake_president';
    ELSE
        v_actor_role := 'stake_presidency_counselor';
    END IF;

    UPDATE public.gathering_place_monthly_reports
    SET previous_status = v_preserved_prev_status,
        status = 'withdrawn',
        withdrawn_by = v_caller_id,
        withdrawn_by_role = v_actor_role,
        withdrawn_at = v_now,
        withdrawal_reason = v_clean_reason,
        last_modified_by = v_caller_id,
        updated_at = v_now
    WHERE id = p_report_id;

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
        'withdrawn',
        v_caller_id,
        v_actor_role,
        COALESCE(v_caller_profile.full_name, 'Authorized Leader'),
        v_clean_reason,
        v_report.version,
        jsonb_build_object(
            'previous_status', v_preserved_prev_status,
            'withdrawn_by_role', v_actor_role
        )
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
        'GATHERING_PLACE_REPORT_WITHDRAWN',
        p_report_id::text,
        'gathering_place_monthly_reports',
        'success',
        jsonb_build_object(
            'previous_status', v_preserved_prev_status,
            'version', v_report.version,
            'reason', v_clean_reason,
            'actor_role', v_actor_role
        )
    );

    RETURN jsonb_build_object(
        'success', TRUE,
        'reportId', p_report_id,
        'status', 'withdrawn',
        'previousStatus', v_preserved_prev_status,
        'withdrawnByRole', v_actor_role,
        'withdrawnAt', v_now
    );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.rpc_withdraw_gathering_place_monthly_report(UUID, TEXT, BOOLEAN) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_withdraw_gathering_place_monthly_report(UUID, TEXT, BOOLEAN) TO authenticated;

-- 6G. RPC: Full Report Version Chain & Audit History
CREATE OR REPLACE FUNCTION public.rpc_get_gathering_place_report_version_chain(
    p_report_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
SET search_path = public, pg_temp
AS $$
DECLARE
    v_caller_id UUID := auth.uid();
    v_can_manage BOOLEAN;
    v_target RECORD;
    v_root_id UUID;
    v_versions JSONB := '[]'::jsonb;
    v_history JSONB := '[]'::jsonb;
BEGIN
    IF v_caller_id IS NULL THEN
        RAISE EXCEPTION 'Authentication required.';
    END IF;

    v_can_manage := public.can_manage_gathering_place_report(v_caller_id);

    IF NOT v_can_manage AND NOT public.can_generate_gathering_place_report(v_caller_id) THEN
        RAISE EXCEPTION 'Permission denied. You are not authorized to inspect Gathering Place report version history.';
    END IF;

    SELECT * INTO v_target
    FROM public.gathering_place_monthly_reports
    WHERE id = p_report_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Report not found.';
    END IF;

    IF NOT v_can_manage AND v_target.status = 'withdrawn' THEN
        RAISE EXCEPTION 'Permission denied. Only System Administrators or Stake Presidency may inspect withdrawn reports.';
    END IF;

    -- Walk up parent_report_id chain to find root version
    WITH RECURSIVE ancestors AS (
        SELECT id, parent_report_id
        FROM public.gathering_place_monthly_reports
        WHERE id = p_report_id
        UNION ALL
        SELECT r.id, r.parent_report_id
        FROM public.gathering_place_monthly_reports r
        JOIN ancestors a ON r.id = a.parent_report_id
    )
    SELECT id INTO v_root_id
    FROM ancestors
    WHERE parent_report_id IS NULL
    LIMIT 1;

    v_root_id := COALESCE(v_root_id, p_report_id);

    WITH RECURSIVE chain AS (
        SELECT r.*
        FROM public.gathering_place_monthly_reports r
        WHERE r.id = v_root_id
        UNION ALL
        SELECT child.*
        FROM public.gathering_place_monthly_reports child
        JOIN chain c ON child.parent_report_id = c.id
    )
    SELECT COALESCE(
        jsonb_agg(
            jsonb_build_object(
                'id', c.id,
                'reportTitle', c.report_title,
                'reportingYear', c.reporting_year,
                'reportingMonth', c.reporting_month,
                'monthName', c.month_name,
                'status', c.status,
                'previousStatus', c.previous_status,
                'version', c.version,
                'parentReportId', c.parent_report_id,
                'expectedVisitsPerYa', c.expected_visits_per_ya,
                'totalEligibleOccurrences', c.total_eligible_occurrences,
                'minimumVisitThreshold', c.minimum_visit_threshold,
                'filterCriteria', c.filter_criteria,
                'leaderSnapshot', c.leader_snapshot,
                'summaryMetrics', c.summary_metrics,
                'unitIds', c.unit_ids,
                'generatedBy', c.generated_by,
                'generatedByName', gen_prof.full_name,
                'generatedAt', c.generated_at,
                'approvedBy', c.approved_by,
                'approvedByName', app_prof.full_name,
                'approvedAt', c.approved_at,
                'approvalNote', c.approval_note,
                'archivedBy', c.archived_by,
                'archivedByName', arc_prof.full_name,
                'archivedAt', c.archived_at,
                'archiveReason', c.archive_reason,
                'withdrawnBy', c.withdrawn_by,
                'withdrawnByRole', c.withdrawn_by_role,
                'withdrawnByName', wd_prof.full_name,
                'withdrawnAt', c.withdrawn_at,
                'withdrawalReason', c.withdrawal_reason,
                'revisionReason', c.revision_reason,
                'revisionTriggerReason', c.revision_trigger_reason,
                'createdAt', c.created_at,
                'updatedAt', c.updated_at,
                'items', COALESCE((
                    SELECT jsonb_agg(
                        jsonb_build_object(
                            'id', i.id,
                            'reportId', i.report_id,
                            'serialNumber', i.serial_number,
                            'memberId', i.member_id,
                            'attendeeName', i.attendee_name,
                            'unitId', i.unit_id,
                            'unitName', i.unit_name,
                            'classGroupDisplay', i.class_group_display,
                            'totalVisits', i.total_visits,
                            'attendedSessionIds', i.attended_session_ids
                        )
                        ORDER BY i.unit_name ASC, i.serial_number ASC, i.attendee_name ASC
                    )
                    FROM public.gathering_place_monthly_report_items i
                    WHERE i.report_id = c.id
                ), '[]'::jsonb)
            )
            ORDER BY c.version ASC, c.created_at ASC
        ),
        '[]'::jsonb
    )
    INTO v_versions
    FROM chain c
    LEFT JOIN public.user_profiles gen_prof ON gen_prof.id = c.generated_by
    LEFT JOIN public.user_profiles app_prof ON app_prof.id = c.approved_by
    LEFT JOIN public.user_profiles arc_prof ON arc_prof.id = c.archived_by
    LEFT JOIN public.user_profiles wd_prof ON wd_prof.id = c.withdrawn_by
    WHERE v_can_manage OR c.status <> 'withdrawn';

    WITH RECURSIVE chain AS (
        SELECT r.id
        FROM public.gathering_place_monthly_reports r
        WHERE r.id = v_root_id
        UNION ALL
        SELECT child.id
        FROM public.gathering_place_monthly_reports child
        JOIN chain c ON child.parent_report_id = c.id
    )
    SELECT COALESCE(
        jsonb_agg(
            jsonb_build_object(
                'id', h.id,
                'reportId', h.report_id,
                'action', h.action,
                'actorId', h.actor_id,
                'actorRole', h.actor_role,
                'actorName', h.actor_name,
                'comment', h.comment,
                'version', h.version,
                'snapshotSummary', h.snapshot_summary,
                'createdAt', h.created_at
            )
            ORDER BY h.created_at DESC
        ),
        '[]'::jsonb
    )
    INTO v_history
    FROM public.gathering_place_report_history h
    WHERE h.report_id IN (SELECT id FROM chain);

    RETURN jsonb_build_object(
        'rootReportId', v_root_id,
        'requestedReportId', p_report_id,
        'versions', v_versions,
        'history', v_history
    );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.rpc_get_gathering_place_report_version_chain(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_get_gathering_place_report_version_chain(UUID) TO authenticated;

COMMIT;
