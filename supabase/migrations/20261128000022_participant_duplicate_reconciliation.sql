-- ============================================================================
-- YSA Attendance Management System (YSA AMS)
-- Stake: Abeokuta Nigeria Obantoko Stake
-- Module: Participant Duplicate Identification, Comparison & Atomic Reconciliation
-- Migration: 20261128000022_participant_duplicate_reconciliation.sql
-- Depends On:
--   - Migrations 1–20
--   - 20261128000021_advanced_gathering_place_report_management.sql
-- ============================================================================
-- Purpose:
--   1. Non-Destructive Historical Participant Identity Preservation:
--      - Extends public.members with is_merged, merged_into_member_id, merged_at,
--        merged_by, merge_reason, merge_event_id, membership_classification.
--      - Extends public.attendance_records with original_member_id, merge_event_id,
--        and additional_classes (preserving legitimate multi-class associations
--        when consolidating overlapping sessions without double-counting visits).
--      - Extends public.session_visitors with merged_into_member_id, merged_at,
--        merged_by, merge_event_id, original_full_name, original_inviting_unit_id.
--      - Extends public.user_roles with can_merge_duplicate_participants (default FALSE)
--        for explicit System Admin delegation to ysa_leader or stake_clerk.
--   2. Duplicate Case Registry, Immutable Merge Events & Granular Reversal Ledger:
--      - public.participant_duplicate_cases
--      - public.participant_merge_events (protected by immutability trigger)
--      - public.participant_merge_attendance_actions (strictly append-only)
--   3. Least-Privilege & Scope-Enforced Authorization Helpers (Section 3.6 Matrix):
--      - public.can_identify_duplicate_participants(UUID)
--      - public.can_merge_duplicate_participants(UUID)
--      - public.rpc_set_participant_merge_authorization(UUID, TEXT, BOOLEAN)
--   4. Atomic Concurrency-Safe Reconciliation RPCs:
--      - rpc_flag_duplicate_participant_case
--      - rpc_dismiss_duplicate_participant_case
--      - rpc_preview_participant_merge
--      - rpc_execute_participant_merge
--      - rpc_reverse_participant_merge
--   5. Individual Analytics Class Preservation:
--      - Updates rpc_get_individual_participation_analytics to expose
--        additional_classes alongside selected_class.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- PART 1: EXTEND CORE TABLES NON-DESTRUCTIVELY
-- ----------------------------------------------------------------------------

ALTER TABLE public.members
ADD COLUMN IF NOT EXISTS is_merged BOOLEAN NOT NULL DEFAULT FALSE,
ADD COLUMN IF NOT EXISTS merged_into_member_id UUID REFERENCES public.members(id) ON DELETE RESTRICT,
ADD COLUMN IF NOT EXISTS merged_at TIMESTAMPTZ DEFAULT NULL,
ADD COLUMN IF NOT EXISTS merged_by UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
ADD COLUMN IF NOT EXISTS merge_reason TEXT DEFAULT NULL,
ADD COLUMN IF NOT EXISTS merge_event_id UUID DEFAULT NULL,
ADD COLUMN IF NOT EXISTS membership_classification TEXT NOT NULL DEFAULT 'member';

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'public.members'::regclass
          AND conname = 'members_membership_classification_check'
    ) THEN
        ALTER TABLE public.members
        ADD CONSTRAINT members_membership_classification_check
        CHECK (membership_classification IN ('member', 'visitor'));
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'public.members'::regclass
          AND conname = 'chk_member_not_merged_into_self'
    ) THEN
        ALTER TABLE public.members
        ADD CONSTRAINT chk_member_not_merged_into_self
        CHECK (merged_into_member_id IS NULL OR merged_into_member_id <> id);
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_members_is_merged
ON public.members(is_merged);

CREATE INDEX IF NOT EXISTS idx_members_merged_into
ON public.members(merged_into_member_id)
WHERE merged_into_member_id IS NOT NULL;

ALTER TABLE public.attendance_records
ADD COLUMN IF NOT EXISTS original_member_id UUID REFERENCES public.members(id) ON DELETE RESTRICT DEFAULT NULL,
ADD COLUMN IF NOT EXISTS merge_event_id UUID DEFAULT NULL,
ADD COLUMN IF NOT EXISTS additional_classes TEXT[] DEFAULT NULL;

CREATE INDEX IF NOT EXISTS idx_attendance_records_original_member
ON public.attendance_records(original_member_id)
WHERE original_member_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_attendance_records_merge_event
ON public.attendance_records(merge_event_id)
WHERE merge_event_id IS NOT NULL;

ALTER TABLE public.session_visitors
ADD COLUMN IF NOT EXISTS merged_into_member_id UUID REFERENCES public.members(id) ON DELETE RESTRICT DEFAULT NULL,
ADD COLUMN IF NOT EXISTS merged_at TIMESTAMPTZ DEFAULT NULL,
ADD COLUMN IF NOT EXISTS merged_by UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL DEFAULT NULL,
ADD COLUMN IF NOT EXISTS merge_event_id UUID DEFAULT NULL,
ADD COLUMN IF NOT EXISTS original_full_name TEXT DEFAULT NULL,
ADD COLUMN IF NOT EXISTS original_inviting_unit_id UUID REFERENCES public.stake_units(id) ON DELETE SET NULL DEFAULT NULL;

CREATE INDEX IF NOT EXISTS idx_session_visitors_merged_into
ON public.session_visitors(merged_into_member_id)
WHERE merged_into_member_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_session_visitors_merge_event
ON public.session_visitors(merge_event_id)
WHERE merge_event_id IS NOT NULL;

ALTER TABLE public.user_roles
ADD COLUMN IF NOT EXISTS can_merge_duplicate_participants BOOLEAN NOT NULL DEFAULT FALSE;

-- ----------------------------------------------------------------------------
-- PART 2: DUPLICATE CASES, MERGE EVENTS & REVERSAL AUDIT LEDGER
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.participant_duplicate_cases (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    source TEXT NOT NULL CHECK (source IN ('system_suggested', 'user_submitted')),
    status TEXT NOT NULL DEFAULT 'open' CHECK (
        status IN ('open', 'under_review', 'merged', 'dismissed', 'reversed')
    ),
    confidence_score NUMERIC(5,2) DEFAULT NULL,
    confidence_level TEXT DEFAULT NULL CHECK (
        confidence_level IS NULL OR confidence_level IN ('high', 'medium', 'low')
    ),
    match_reasons JSONB NOT NULL DEFAULT '[]'::jsonb,
    candidate_fingerprint TEXT NOT NULL,
    participant_refs JSONB NOT NULL DEFAULT '[]'::jsonb,
    unit_ids UUID[] NOT NULL DEFAULT '{}',
    submitted_by UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
    submitted_by_role TEXT DEFAULT NULL,
    submission_note TEXT DEFAULT NULL,
    dismissed_by UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
    dismissed_at TIMESTAMPTZ DEFAULT NULL,
    dismissal_reason TEXT DEFAULT NULL,
    merge_event_id UUID DEFAULT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

CREATE INDEX IF NOT EXISTS idx_dup_cases_status
ON public.participant_duplicate_cases(status);

CREATE INDEX IF NOT EXISTS idx_dup_cases_fingerprint
ON public.participant_duplicate_cases(candidate_fingerprint);

CREATE INDEX IF NOT EXISTS idx_dup_cases_unit_ids
ON public.participant_duplicate_cases USING GIN(unit_ids);

CREATE TABLE IF NOT EXISTS public.participant_merge_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    duplicate_case_id UUID REFERENCES public.participant_duplicate_cases(id) ON DELETE SET NULL,
    source TEXT NOT NULL CHECK (source IN ('system_suggested', 'user_submitted')),
    initiated_by UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
    executed_by UUID NOT NULL REFERENCES public.user_profiles(id) ON DELETE RESTRICT,
    executed_by_role TEXT NOT NULL,
    reason TEXT NOT NULL CHECK (char_length(btrim(reason)) >= 5),
    surviving_participant_type TEXT NOT NULL CHECK (surviving_participant_type IN ('member', 'visitor')),
    surviving_member_id UUID REFERENCES public.members(id) ON DELETE RESTRICT,
    surviving_snapshot_before JSONB NOT NULL,
    surviving_snapshot_after JSONB NOT NULL,
    field_selections JSONB NOT NULL DEFAULT '{}'::jsonb,
    merged_records_snapshot JSONB NOT NULL DEFAULT '[]'::jsonb,
    attendance_reconciliation_summary JSONB NOT NULL DEFAULT '{}'::jsonb,
    affected_unit_ids UUID[] NOT NULL DEFAULT '{}',
    affected_report_ids UUID[] NOT NULL DEFAULT '{}',
    status TEXT NOT NULL DEFAULT 'applied' CHECK (status IN ('applied', 'reversed')),
    reversed_by UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
    reversed_at TIMESTAMPTZ DEFAULT NULL,
    reversal_reason TEXT DEFAULT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

CREATE INDEX IF NOT EXISTS idx_merge_events_surviving_member
ON public.participant_merge_events(surviving_member_id);

CREATE INDEX IF NOT EXISTS idx_merge_events_status
ON public.participant_merge_events(status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_merge_events_affected_units
ON public.participant_merge_events USING GIN(affected_unit_ids);

CREATE TABLE IF NOT EXISTS public.participant_merge_attendance_actions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    merge_event_id UUID NOT NULL REFERENCES public.participant_merge_events(id) ON DELETE CASCADE,
    action_type TEXT NOT NULL CHECK (
        action_type IN (
            'retained_survivor_record',
            'transferred_member_attendance',
            'voided_duplicate_same_session',
            'consolidated_multiclass_same_session',
            'converted_visitor_to_member_attendance',
            'consolidated_visitor_attendance',
            'voided_duplicate_visitor_same_session',
            'preserved_voided_record'
        )
    ),
    session_id UUID NOT NULL REFERENCES public.activity_sessions(id) ON DELETE RESTRICT,
    source_attendance_record_id UUID REFERENCES public.attendance_records(id) ON DELETE RESTRICT,
    target_attendance_record_id UUID REFERENCES public.attendance_records(id) ON DELETE RESTRICT,
    source_session_visitor_id UUID REFERENCES public.session_visitors(id) ON DELETE RESTRICT,
    original_member_id UUID REFERENCES public.members(id) ON DELETE RESTRICT,
    new_member_id UUID REFERENCES public.members(id) ON DELETE RESTRICT,
    original_values JSONB NOT NULL DEFAULT '{}'::jsonb,
    new_values JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

CREATE INDEX IF NOT EXISTS idx_merge_att_actions_event
ON public.participant_merge_attendance_actions(merge_event_id);

CREATE INDEX IF NOT EXISTS idx_merge_att_actions_session
ON public.participant_merge_attendance_actions(session_id);

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'fk_members_merge_event'
    ) THEN
        ALTER TABLE public.members
        ADD CONSTRAINT fk_members_merge_event
        FOREIGN KEY (merge_event_id) REFERENCES public.participant_merge_events(id) ON DELETE SET NULL;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'fk_attendance_records_merge_event'
    ) THEN
        ALTER TABLE public.attendance_records
        ADD CONSTRAINT fk_attendance_records_merge_event
        FOREIGN KEY (merge_event_id) REFERENCES public.participant_merge_events(id) ON DELETE SET NULL;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'fk_session_visitors_merge_event'
    ) THEN
        ALTER TABLE public.session_visitors
        ADD CONSTRAINT fk_session_visitors_merge_event
        FOREIGN KEY (merge_event_id) REFERENCES public.participant_merge_events(id) ON DELETE SET NULL;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'fk_duplicate_cases_merge_event'
    ) THEN
        ALTER TABLE public.participant_duplicate_cases
        ADD CONSTRAINT fk_duplicate_cases_merge_event
        FOREIGN KEY (merge_event_id) REFERENCES public.participant_merge_events(id) ON DELETE SET NULL;
    END IF;
END $$;

-- Protect merge audit history
CREATE OR REPLACE FUNCTION public.fn_protect_participant_merge_events()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'Participant merge events are immutable audit records and cannot be deleted.';
    END IF;

    IF TG_OP = 'UPDATE' THEN
        IF OLD.status = 'reversed' THEN
            RAISE EXCEPTION 'Reversed participant merge events are immutable.';
        END IF;

        IF current_setting('ysa.finalizing_merge_event', true) = 'true'
           AND OLD.status = 'applied'
           AND NEW.status = 'applied'
           AND OLD.surviving_snapshot_after = '{}'::jsonb
           AND NEW.surviving_snapshot_after <> '{}'::jsonb
        THEN
            IF NEW.duplicate_case_id IS DISTINCT FROM OLD.duplicate_case_id
               OR NEW.source IS DISTINCT FROM OLD.source
               OR NEW.initiated_by IS DISTINCT FROM OLD.initiated_by
               OR NEW.executed_by IS DISTINCT FROM OLD.executed_by
               OR NEW.executed_by_role IS DISTINCT FROM OLD.executed_by_role
               OR NEW.reason IS DISTINCT FROM OLD.reason
               OR NEW.surviving_participant_type IS DISTINCT FROM OLD.surviving_participant_type
               OR NEW.surviving_member_id IS DISTINCT FROM OLD.surviving_member_id
               OR NEW.surviving_snapshot_before IS DISTINCT FROM OLD.surviving_snapshot_before
               OR NEW.field_selections IS DISTINCT FROM OLD.field_selections
               OR NEW.created_at IS DISTINCT FROM OLD.created_at
            THEN
                RAISE EXCEPTION 'Participant merge audit header fields cannot be altered during finalization.';
            END IF;
            RETURN NEW;
        END IF;

        IF NEW.status <> 'reversed'
           OR NEW.duplicate_case_id IS DISTINCT FROM OLD.duplicate_case_id
           OR NEW.source IS DISTINCT FROM OLD.source
           OR NEW.initiated_by IS DISTINCT FROM OLD.initiated_by
           OR NEW.executed_by IS DISTINCT FROM OLD.executed_by
           OR NEW.executed_by_role IS DISTINCT FROM OLD.executed_by_role
           OR NEW.reason IS DISTINCT FROM OLD.reason
           OR NEW.surviving_participant_type IS DISTINCT FROM OLD.surviving_participant_type
           OR NEW.surviving_member_id IS DISTINCT FROM OLD.surviving_member_id
           OR NEW.surviving_snapshot_before IS DISTINCT FROM OLD.surviving_snapshot_before
           OR NEW.surviving_snapshot_after IS DISTINCT FROM OLD.surviving_snapshot_after
           OR NEW.field_selections IS DISTINCT FROM OLD.field_selections
           OR NEW.merged_records_snapshot IS DISTINCT FROM OLD.merged_records_snapshot
           OR NEW.attendance_reconciliation_summary IS DISTINCT FROM OLD.attendance_reconciliation_summary
           OR NEW.affected_unit_ids IS DISTINCT FROM OLD.affected_unit_ids
           OR NEW.affected_report_ids IS DISTINCT FROM OLD.affected_report_ids
           OR NEW.created_at IS DISTINCT FROM OLD.created_at
        THEN
            RAISE EXCEPTION 'Participant merge audit snapshots cannot be mutated; only status transition to reversed is allowed.';
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_participant_merge_events ON public.participant_merge_events;
CREATE TRIGGER trg_protect_participant_merge_events
BEFORE UPDATE OR DELETE ON public.participant_merge_events
FOR EACH ROW
EXECUTE FUNCTION public.fn_protect_participant_merge_events();

CREATE OR REPLACE FUNCTION public.fn_protect_participant_merge_att_actions()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    RAISE EXCEPTION 'Participant merge attendance actions are strictly append-only.';
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_participant_merge_att_actions ON public.participant_merge_attendance_actions;
CREATE TRIGGER trg_protect_participant_merge_att_actions
BEFORE UPDATE OR DELETE ON public.participant_merge_attendance_actions
FOR EACH ROW
EXECUTE FUNCTION public.fn_protect_participant_merge_att_actions();

-- ----------------------------------------------------------------------------
-- PART 3: DUPLICATE AUTHORIZATION HELPERS (TABLE 3.6 MATRIX)
-- ----------------------------------------------------------------------------

-- Identify / Flag & Compare permission (scoped to assigned units unless stake-wide)
CREATE OR REPLACE FUNCTION public.can_identify_duplicate_participants(p_user_id UUID)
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
                  ur.role_name IN ('bishop', 'branch_president', 'ward_clerk', 'branch_clerk')
                  AND EXISTS (SELECT 1 FROM public.get_user_assigned_units(p_user_id))
              )
          )
    );
$$;

REVOKE EXECUTE ON FUNCTION public.can_identify_duplicate_participants(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.can_identify_duplicate_participants(UUID) TO authenticated;

-- Execute Merge permission:
--   system_admin: Yes
--   stake_presidency: Yes
--   ysa_leader: ONLY if explicitly authorized (can_merge_duplicate_participants = TRUE) AND has valid scope
--   stake_clerk: ONLY if explicitly authorized (can_merge_duplicate_participants = TRUE)
--   bishop, branch_president, ward_clerk, branch_clerk, public attendee: NO
CREATE OR REPLACE FUNCTION public.can_merge_duplicate_participants(p_user_id UUID)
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
              ur.role_name IN ('system_admin', 'stake_presidency')
              OR (
                  ur.role_name = 'ysa_leader'
                  AND ur.can_merge_duplicate_participants = TRUE
                  AND (
                      public.is_explicit_stake_ysa_leader(p_user_id)
                      OR EXISTS (SELECT 1 FROM public.get_user_assigned_units(p_user_id))
                  )
              )
              OR (
                  ur.role_name = 'stake_clerk'
                  AND ur.can_merge_duplicate_participants = TRUE
              )
          )
    );
$$;

REVOKE EXECUTE ON FUNCTION public.can_merge_duplicate_participants(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.can_merge_duplicate_participants(UUID) TO authenticated;

-- Admin-only delegation RPC for ysa_leader or stake_clerk
CREATE OR REPLACE FUNCTION public.rpc_set_participant_merge_authorization(
    p_user_id UUID,
    p_role_name TEXT,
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
        RAISE EXCEPTION 'Permission denied. Only System Administrators may delegate participant merge authority.';
    END IF;

    IF p_role_name NOT IN ('ysa_leader', 'stake_clerk') THEN
        RAISE EXCEPTION 'Explicit participant merge delegation is permitted only for ysa_leader or stake_clerk roles.';
    END IF;

    UPDATE public.user_roles
    SET can_merge_duplicate_participants = COALESCE(p_authorized, FALSE)
    WHERE user_id = p_user_id
      AND role_name = p_role_name;

    GET DIAGNOSTICS v_updated_count = ROW_COUNT;

    IF v_updated_count = 0 THEN
        RAISE EXCEPTION 'Target user does not hold the % role.', p_role_name;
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
        'PARTICIPANT_MERGE_AUTH_UPDATED',
        p_user_id::text,
        'user_roles',
        'success',
        jsonb_build_object(
            'target_user_id', p_user_id,
            'role_name', p_role_name,
            'can_merge_duplicate_participants', COALESCE(p_authorized, FALSE)
        )
    );

    RETURN jsonb_build_object(
        'success', TRUE,
        'userId', p_user_id,
        'roleName', p_role_name,
        'canMergeDuplicateParticipants', COALESCE(p_authorized, FALSE)
    );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.rpc_set_participant_merge_authorization(UUID, TEXT, BOOLEAN) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_set_participant_merge_authorization(UUID, TEXT, BOOLEAN) TO authenticated;

-- Helper: check whether caller has stake-wide participant scope
CREATE OR REPLACE FUNCTION public.is_stake_wide_duplicate_reader(p_user_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public, pg_temp
AS $$
    SELECT (
        public.is_stake_wide_leader(p_user_id)
        OR public.is_stake_clerk(p_user_id)
        OR public.is_explicit_stake_ysa_leader(p_user_id)
    );
$$;

REVOKE ALL ON FUNCTION public.is_stake_wide_duplicate_reader(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_stake_wide_duplicate_reader(UUID) TO authenticated;

-- ----------------------------------------------------------------------------
-- PART 4: ROW-LEVEL SECURITY FOR DUPLICATE CASES & MERGE HISTORY
-- ----------------------------------------------------------------------------

ALTER TABLE public.participant_duplicate_cases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.participant_duplicate_cases FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.participant_duplicate_cases FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.participant_duplicate_cases TO authenticated;

DROP POLICY IF EXISTS policy_dup_cases_select ON public.participant_duplicate_cases;
CREATE POLICY policy_dup_cases_select ON public.participant_duplicate_cases
FOR SELECT TO authenticated
USING (
    public.can_identify_duplicate_participants(auth.uid())
    AND (
        public.is_stake_wide_duplicate_reader(auth.uid())
        OR (
            COALESCE(array_length(unit_ids, 1), 0) > 0
            AND unit_ids <@ COALESCE(
                (SELECT array_agg(uau.unit_id) FROM public.get_user_assigned_units(auth.uid()) uau),
                '{}'::uuid[]
            )
        )
    )
);

DROP POLICY IF EXISTS policy_dup_cases_no_direct_write ON public.participant_duplicate_cases;
CREATE POLICY policy_dup_cases_no_direct_write ON public.participant_duplicate_cases
FOR ALL TO authenticated
USING (FALSE)
WITH CHECK (FALSE);

ALTER TABLE public.participant_merge_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.participant_merge_events FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.participant_merge_events FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.participant_merge_events TO authenticated;

DROP POLICY IF EXISTS policy_merge_events_select ON public.participant_merge_events;
CREATE POLICY policy_merge_events_select ON public.participant_merge_events
FOR SELECT TO authenticated
USING (
    public.can_identify_duplicate_participants(auth.uid())
    AND (
        public.is_stake_wide_duplicate_reader(auth.uid())
        OR (
            COALESCE(array_length(affected_unit_ids, 1), 0) > 0
            AND affected_unit_ids <@ COALESCE(
                (SELECT array_agg(uau.unit_id) FROM public.get_user_assigned_units(auth.uid()) uau),
                '{}'::uuid[]
            )
        )
    )
);

DROP POLICY IF EXISTS policy_merge_events_no_direct_write ON public.participant_merge_events;
CREATE POLICY policy_merge_events_no_direct_write ON public.participant_merge_events
FOR ALL TO authenticated
USING (FALSE)
WITH CHECK (FALSE);

ALTER TABLE public.participant_merge_attendance_actions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.participant_merge_attendance_actions FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.participant_merge_attendance_actions FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.participant_merge_attendance_actions TO authenticated;

DROP POLICY IF EXISTS policy_merge_att_actions_select ON public.participant_merge_attendance_actions;
CREATE POLICY policy_merge_att_actions_select ON public.participant_merge_attendance_actions
FOR SELECT TO authenticated
USING (
    public.can_identify_duplicate_participants(auth.uid())
    AND EXISTS (
        SELECT 1
        FROM public.participant_merge_events pme
        WHERE pme.id = participant_merge_attendance_actions.merge_event_id
          AND (
              public.is_stake_wide_duplicate_reader(auth.uid())
              OR (
                  COALESCE(array_length(pme.affected_unit_ids, 1), 0) > 0
                  AND pme.affected_unit_ids <@ COALESCE(
                      (SELECT array_agg(uau.unit_id) FROM public.get_user_assigned_units(auth.uid()) uau),
                      '{}'::uuid[]
                  )
              )
          )
    )
);

DROP POLICY IF EXISTS policy_merge_att_actions_no_direct_write ON public.participant_merge_attendance_actions;
CREATE POLICY policy_merge_att_actions_no_direct_write ON public.participant_merge_attendance_actions
FOR ALL TO authenticated
USING (FALSE)
WITH CHECK (FALSE);

-- ----------------------------------------------------------------------------
-- PART 5: INTERNAL HELPER TO RESOLVE & SCOPE-CHECK PARTICIPANT REFERENCES
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.fn_resolve_participant_ref_unit(
    p_ref JSONB
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
SET search_path = public, pg_temp
AS $$
DECLARE
    v_kind TEXT := p_ref->>'kind';
    v_unit_id UUID;
BEGIN
    IF v_kind = 'member' THEN
        SELECT home_unit_id INTO v_unit_id
        FROM public.members
        WHERE id = (p_ref->>'memberId')::UUID;
        RETURN v_unit_id;
    ELSIF v_kind = 'visitor' THEN
        IF NULLIF(btrim(COALESCE(p_ref->>'unitId', '')), '') IS NOT NULL THEN
            RETURN (p_ref->>'unitId')::UUID;
        END IF;
        SELECT inviting_unit_id INTO v_unit_id
        FROM public.session_visitors
        WHERE id = (p_ref->>'visitorRecordId')::UUID;
        RETURN v_unit_id;
    END IF;
    RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.fn_resolve_participant_ref_unit(JSONB) FROM PUBLIC, anon, authenticated;

-- Computes canonical fingerprint across sorted participant ref keys
CREATE OR REPLACE FUNCTION public.fn_compute_duplicate_fingerprint(
    p_participant_refs JSONB
)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
AS $$
    SELECT string_agg(
        CASE
            WHEN elem->>'kind' = 'member' THEN 'm:' || lower(elem->>'memberId')
            ELSE 'v:' || lower(btrim(COALESCE(elem->>'fullName', ''))) || ':' || COALESCE(lower(elem->>'unitId'), 'none')
        END,
        '|' ORDER BY
        CASE
            WHEN elem->>'kind' = 'member' THEN 'm:' || lower(elem->>'memberId')
            ELSE 'v:' || lower(btrim(COALESCE(elem->>'fullName', ''))) || ':' || COALESCE(lower(elem->>'unitId'), 'none')
        END ASC
    )
    FROM jsonb_array_elements(COALESCE(p_participant_refs, '[]'::jsonb)) elem;
$$;

REVOKE ALL ON FUNCTION public.fn_compute_duplicate_fingerprint(JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_compute_duplicate_fingerprint(JSONB) TO authenticated;

-- ----------------------------------------------------------------------------
-- PART 6: FLAG & DISMISS DUPLICATE CASES RPCS
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.rpc_flag_duplicate_participant_case(
    p_source TEXT,
    p_participant_refs JSONB,
    p_confidence_score NUMERIC DEFAULT NULL,
    p_confidence_level TEXT DEFAULT NULL,
    p_match_reasons JSONB DEFAULT '[]'::jsonb,
    p_submission_note TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_caller_id UUID := auth.uid();
    v_is_stake_wide BOOLEAN;
    v_caller_role TEXT;
    v_ref JSONB;
    v_unit_id UUID;
    v_unit_ids UUID[] := '{}';
    v_fingerprint TEXT;
    v_case_id UUID;
    v_existing RECORD;
    v_member RECORD;
BEGIN
    IF v_caller_id IS NULL THEN
        RAISE EXCEPTION 'Authentication required.';
    END IF;

    IF NOT public.can_identify_duplicate_participants(v_caller_id) THEN
        RAISE EXCEPTION 'Permission denied. Your role or unit scope does not permit identifying duplicate participants.';
    END IF;

    IF p_source NOT IN ('system_suggested', 'user_submitted') THEN
        RAISE EXCEPTION 'Invalid duplicate identification source: %.', p_source;
    END IF;

    IF p_participant_refs IS NULL OR jsonb_array_length(p_participant_refs) < 2 THEN
        RAISE EXCEPTION 'At least two distinct participant records are required to flag a duplicate case.';
    END IF;

    v_is_stake_wide := public.is_stake_wide_duplicate_reader(v_caller_id);

    FOR v_ref IN SELECT * FROM jsonb_array_elements(p_participant_refs)
    LOOP
        IF (v_ref->>'kind') = 'member' THEN
            SELECT * INTO v_member
            FROM public.members
            WHERE id = (v_ref->>'memberId')::UUID;

            IF NOT FOUND THEN
                RAISE EXCEPTION 'Participant member record (%) was not found.', v_ref->>'memberId';
            END IF;

            IF v_member.is_merged THEN
                RAISE EXCEPTION 'Member "%" has already been merged into another record.', v_member.full_name;
            END IF;

            v_unit_id := v_member.home_unit_id;
        ELSIF (v_ref->>'kind') = 'visitor' THEN
            v_unit_id := public.fn_resolve_participant_ref_unit(v_ref);
        ELSE
            RAISE EXCEPTION 'Invalid participant reference kind: %.', COALESCE(v_ref->>'kind', 'null');
        END IF;

        IF NOT v_is_stake_wide THEN
            IF v_unit_id IS NULL OR NOT EXISTS (
                SELECT 1
                FROM public.get_user_assigned_units(v_caller_id) uau
                WHERE uau.unit_id = v_unit_id
            ) THEN
                RAISE EXCEPTION 'Permission denied: One or more selected participants fall outside your authorized unit scope.';
            END IF;
        END IF;

        IF v_unit_id IS NOT NULL AND NOT (v_unit_id = ANY(v_unit_ids)) THEN
            v_unit_ids := array_append(v_unit_ids, v_unit_id);
        END IF;
    END LOOP;

    v_fingerprint := public.fn_compute_duplicate_fingerprint(p_participant_refs);

    SELECT role_name INTO v_caller_role
    FROM public.user_roles
    WHERE user_id = v_caller_id
    ORDER BY CASE role_name
        WHEN 'system_admin' THEN 1
        WHEN 'stake_presidency' THEN 2
        WHEN 'stake_clerk' THEN 3
        WHEN 'ysa_leader' THEN 4
        WHEN 'bishop' THEN 5
        WHEN 'branch_president' THEN 6
        WHEN 'ward_clerk' THEN 7
        ELSE 8
    END
    LIMIT 1;

    SELECT * INTO v_existing
    FROM public.participant_duplicate_cases
    WHERE candidate_fingerprint = v_fingerprint
      AND status IN ('open', 'under_review')
    LIMIT 1;

    IF FOUND THEN
        UPDATE public.participant_duplicate_cases
        SET source = CASE WHEN source = 'user_submitted' OR p_source = 'user_submitted' THEN 'user_submitted' ELSE source END,
            confidence_score = COALESCE(p_confidence_score, confidence_score),
            confidence_level = COALESCE(p_confidence_level, confidence_level),
            match_reasons = COALESCE(p_match_reasons, match_reasons),
            submission_note = COALESCE(NULLIF(btrim(COALESCE(p_submission_note, '')), ''), submission_note),
            updated_at = timezone('utc'::text, now())
        WHERE id = v_existing.id
        RETURNING id INTO v_case_id;
    ELSE
        INSERT INTO public.participant_duplicate_cases (
            source,
            status,
            confidence_score,
            confidence_level,
            match_reasons,
            candidate_fingerprint,
            participant_refs,
            unit_ids,
            submitted_by,
            submitted_by_role,
            submission_note
        )
        VALUES (
            p_source,
            'open',
            p_confidence_score,
            p_confidence_level,
            COALESCE(p_match_reasons, '[]'::jsonb),
            v_fingerprint,
            p_participant_refs,
            v_unit_ids,
            v_caller_id,
            v_caller_role,
            NULLIF(btrim(COALESCE(p_submission_note, '')), '')
        )
        RETURNING id INTO v_case_id;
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
        'PARTICIPANT_DUPLICATE_CASE_FLAGGED',
        v_case_id::text,
        'participant_duplicate_cases',
        'success',
        jsonb_build_object(
            'source', p_source,
            'fingerprint', v_fingerprint,
            'unit_ids', v_unit_ids,
            'note', p_submission_note
        )
    );

    RETURN jsonb_build_object(
        'success', TRUE,
        'caseId', v_case_id,
        'fingerprint', v_fingerprint,
        'status', 'open',
        'source', p_source
    );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.rpc_flag_duplicate_participant_case(TEXT, JSONB, NUMERIC, TEXT, JSONB, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_flag_duplicate_participant_case(TEXT, JSONB, NUMERIC, TEXT, JSONB, TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION public.rpc_dismiss_duplicate_participant_case(
    p_case_id UUID DEFAULT NULL,
    p_reason TEXT DEFAULT NULL,
    p_participant_refs JSONB DEFAULT NULL,
    p_candidate_fingerprint TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_caller_id UUID := auth.uid();
    v_is_stake_wide BOOLEAN;
    v_clean_reason TEXT;
    v_case RECORD;
    v_case_id UUID;
    v_fingerprint TEXT;
    v_ref JSONB;
    v_unit_id UUID;
    v_unit_ids UUID[] := '{}';
    v_now TIMESTAMPTZ := timezone('utc'::text, now());
BEGIN
    IF v_caller_id IS NULL THEN
        RAISE EXCEPTION 'Authentication required.';
    END IF;

    IF NOT public.can_identify_duplicate_participants(v_caller_id) THEN
        RAISE EXCEPTION 'Permission denied.';
    END IF;

    v_clean_reason := NULLIF(btrim(COALESCE(p_reason, '')), '');
    IF v_clean_reason IS NULL OR char_length(v_clean_reason) < 5 THEN
        RAISE EXCEPTION 'A reason (minimum 5 characters) is required when dismissing a duplicate suggestion.';
    END IF;

    v_is_stake_wide := public.is_stake_wide_duplicate_reader(v_caller_id);

    IF p_case_id IS NOT NULL THEN
        SELECT * INTO v_case
        FROM public.participant_duplicate_cases
        WHERE id = p_case_id
        FOR UPDATE;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Duplicate case not found.';
        END IF;

        IF v_case.status = 'merged' THEN
            RAISE EXCEPTION 'Merged duplicate cases cannot be dismissed.';
        END IF;

        IF NOT v_is_stake_wide AND NOT (
            v_case.unit_ids <@ COALESCE(
                (SELECT array_agg(uau.unit_id) FROM public.get_user_assigned_units(v_caller_id) uau),
                '{}'::uuid[]
            )
        ) THEN
            RAISE EXCEPTION 'Permission denied: Case falls outside your authorized unit scope.';
        END IF;

        UPDATE public.participant_duplicate_cases
        SET status = 'dismissed',
            dismissed_by = v_caller_id,
            dismissed_at = v_now,
            dismissal_reason = v_clean_reason,
            updated_at = v_now
        WHERE id = p_case_id;

        v_case_id := p_case_id;
        v_fingerprint := v_case.candidate_fingerprint;
    ELSE
        IF p_participant_refs IS NULL OR jsonb_array_length(p_participant_refs) < 2 THEN
            RAISE EXCEPTION 'Participant references are required when dismissing a suggestion.';
        END IF;

        FOR v_ref IN SELECT * FROM jsonb_array_elements(p_participant_refs)
        LOOP
            v_unit_id := public.fn_resolve_participant_ref_unit(v_ref);
            IF NOT v_is_stake_wide THEN
                IF v_unit_id IS NULL OR NOT EXISTS (
                    SELECT 1 FROM public.get_user_assigned_units(v_caller_id) uau WHERE uau.unit_id = v_unit_id
                ) THEN
                    RAISE EXCEPTION 'Permission denied: One or more participants fall outside your unit scope.';
                END IF;
            END IF;
            IF v_unit_id IS NOT NULL AND NOT (v_unit_id = ANY(v_unit_ids)) THEN
                v_unit_ids := array_append(v_unit_ids, v_unit_id);
            END IF;
        END LOOP;

        v_fingerprint := COALESCE(
            NULLIF(btrim(COALESCE(p_candidate_fingerprint, '')), ''),
            public.fn_compute_duplicate_fingerprint(p_participant_refs)
        );

        INSERT INTO public.participant_duplicate_cases (
            source,
            status,
            candidate_fingerprint,
            participant_refs,
            unit_ids,
            submitted_by,
            dismissed_by,
            dismissed_at,
            dismissal_reason
        )
        VALUES (
            'system_suggested',
            'dismissed',
            v_fingerprint,
            p_participant_refs,
            v_unit_ids,
            v_caller_id,
            v_caller_id,
            v_now,
            v_clean_reason
        )
        RETURNING id INTO v_case_id;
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
        'PARTICIPANT_DUPLICATE_CASE_DISMISSED',
        v_case_id::text,
        'participant_duplicate_cases',
        'success',
        jsonb_build_object(
            'fingerprint', v_fingerprint,
            'reason', v_clean_reason
        )
    );

    RETURN jsonb_build_object(
        'success', TRUE,
        'caseId', v_case_id,
        'fingerprint', v_fingerprint,
        'status', 'dismissed'
    );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.rpc_dismiss_duplicate_participant_case(UUID, TEXT, JSONB, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_dismiss_duplicate_participant_case(UUID, TEXT, JSONB, TEXT) TO authenticated;

-- ----------------------------------------------------------------------------
-- PART 7: SERVER-SIDE MERGE RECONCILIATION PREVIEW RPC
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.rpc_preview_participant_merge(
    p_surviving_ref JSONB,
    p_duplicate_refs JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
SET search_path = public, pg_temp
AS $$
DECLARE
    v_caller_id UUID := auth.uid();
    v_is_stake_wide BOOLEAN;
    v_can_view_contact BOOLEAN;
    v_all_refs JSONB;
    v_ref JSONB;
    v_unit_id UUID;
    v_member_ids UUID[] := '{}';
    v_all_unit_ids UUID[] := '{}';
    v_visitor_clauses JSONB := '[]'::jsonb;
    v_surviving_key TEXT;
    v_session_rows JSONB := '[]'::jsonb;
    v_participants JSONB := '[]'::jsonb;
    v_affected_reports JSONB := '[]'::jsonb;
    v_projected_distinct_visits INT := 0;
    v_overlapping_sessions INT := 0;
    v_multiclass_preserved INT := 0;
    v_same_session_dedup INT := 0;
    v_transferred_visits INT := 0;
    v_voided_untouched INT := 0;
    v_surv_visits INT := 0;
    v_dup_visits INT := 0;
    v_projected_classes TEXT[] := '{}';
    v_m RECORD;
    v_rec RECORD;
    v_surv_rec RECORD;
    v_dup_recs RECORD;
    v_session_id UUID;
    v_session_ids UUID[];
    v_has_surv BOOLEAN;
    v_has_dup BOOLEAN;
    v_surv_class TEXT;
    v_dup_classes TEXT[];
    v_action_label TEXT;
    v_monthly_periods TEXT[] := '{}';
BEGIN
    IF v_caller_id IS NULL THEN
        RAISE EXCEPTION 'Authentication required.';
    END IF;

    IF NOT public.can_identify_duplicate_participants(v_caller_id) THEN
        RAISE EXCEPTION 'Permission denied. You are not authorized to compare duplicate participant records.';
    END IF;

    IF p_surviving_ref IS NULL OR p_duplicate_refs IS NULL OR jsonb_array_length(p_duplicate_refs) < 1 THEN
        RAISE EXCEPTION 'A surviving participant and at least one duplicate participant are required for preview.';
    END IF;

    v_is_stake_wide := public.is_stake_wide_duplicate_reader(v_caller_id);

    -- Privacy protection: ward/branch clerks and un-delegated clerks without operational contact access get masked contact info
    SELECT (
        public.is_stake_wide_leader(v_caller_id)
        OR EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = v_caller_id AND role_name IN ('ysa_leader', 'bishop', 'branch_president'))
        OR public.can_merge_duplicate_participants(v_caller_id)
    ) INTO v_can_view_contact;

    v_all_refs := jsonb_build_array(p_surviving_ref) || p_duplicate_refs;
    v_surviving_key := CASE
        WHEN p_surviving_ref->>'kind' = 'member' THEN 'm:' || lower(p_surviving_ref->>'memberId')
        ELSE 'v:' || lower(btrim(COALESCE(p_surviving_ref->>'fullName', ''))) || ':' || COALESCE(lower(p_surviving_ref->>'unitId'), 'none')
    END;

    -- Build participant identity summaries and enforce unit scope
    FOR v_ref IN SELECT * FROM jsonb_array_elements(v_all_refs)
    LOOP
        IF (v_ref->>'kind') = 'member' THEN
            SELECT m.*, su.unit_name
            INTO v_m
            FROM public.members m
            LEFT JOIN public.stake_units su ON su.id = m.home_unit_id
            WHERE m.id = (v_ref->>'memberId')::UUID;

            IF NOT FOUND THEN
                RAISE EXCEPTION 'Member record (%) not found.', v_ref->>'memberId';
            END IF;

            IF v_m.is_merged THEN
                RAISE EXCEPTION 'Member "%" has already been merged into another record.', v_m.full_name;
            END IF;

            v_unit_id := v_m.home_unit_id;
            IF NOT v_is_stake_wide AND (v_unit_id IS NULL OR NOT EXISTS (
                SELECT 1 FROM public.get_user_assigned_units(v_caller_id) uau WHERE uau.unit_id = v_unit_id
            )) THEN
                RAISE EXCEPTION 'Permission denied: Participant "%" belongs to an unauthorized unit.', v_m.full_name;
            END IF;

            IF NOT (v_m.id = ANY(v_member_ids)) THEN
                v_member_ids := array_append(v_member_ids, v_m.id);
            END IF;
            IF v_unit_id IS NOT NULL AND NOT (v_unit_id = ANY(v_all_unit_ids)) THEN
                v_all_unit_ids := array_append(v_all_unit_ids, v_unit_id);
            END IF;

            v_participants := v_participants || jsonb_build_object(
                'refKey', 'm:' || lower(v_m.id::text),
                'kind', 'member',
                'isSurvivor', ('m:' || lower(v_m.id::text)) = v_surviving_key,
                'memberId', v_m.id,
                'fullName', v_m.full_name,
                'preferredName', v_m.preferred_name,
                'unitId', v_m.home_unit_id,
                'unitName', COALESCE(v_m.unit_name, 'Unit'),
                'classification', COALESCE(v_m.membership_classification, 'member'),
                'phoneNumber', CASE WHEN v_can_view_contact THEN v_m.phone_number ELSE public.fn_mask_verified_contact('phone', v_m.phone_number) END,
                'email', CASE WHEN v_can_view_contact THEN v_m.email ELSE public.fn_mask_verified_contact('email', v_m.email) END,
                'memberNumber', CASE WHEN v_can_view_contact THEN v_m.member_number ELSE NULL END,
                'createdAt', v_m.created_at,
                'updatedAt', v_m.updated_at,
                'activeAttendanceCount', (SELECT COUNT(*)::INT FROM public.attendance_records ar WHERE ar.member_id = v_m.id AND ar.is_voided = FALSE),
                'voidedAttendanceCount', (SELECT COUNT(*)::INT FROM public.attendance_records ar WHERE ar.member_id = v_m.id AND ar.is_voided = TRUE),
                'manualAdjustmentCount', (SELECT COUNT(*)::INT FROM public.attendance_adjustments aa WHERE aa.member_id = v_m.id),
                'correctionCount', (SELECT COUNT(*)::INT FROM public.attendance_corrections ac WHERE ac.target_member_id = v_m.id OR (ac.old_values->>'memberId') = v_m.id::text)
            );
        ELSIF (v_ref->>'kind') = 'visitor' THEN
            v_unit_id := public.fn_resolve_participant_ref_unit(v_ref);
            IF NOT v_is_stake_wide AND (v_unit_id IS NULL OR NOT EXISTS (
                SELECT 1 FROM public.get_user_assigned_units(v_caller_id) uau WHERE uau.unit_id = v_unit_id
            )) THEN
                RAISE EXCEPTION 'Permission denied: Visitor participant falls outside your authorized unit scope.';
            END IF;
            IF v_unit_id IS NOT NULL AND NOT (v_unit_id = ANY(v_all_unit_ids)) THEN
                v_all_unit_ids := array_append(v_all_unit_ids, v_unit_id);
            END IF;
            v_visitor_clauses := v_visitor_clauses || v_ref;

            v_participants := v_participants || jsonb_build_object(
                'refKey', 'v:' || lower(btrim(COALESCE(v_ref->>'fullName', ''))) || ':' || COALESCE(lower(v_unit_id::text), 'none'),
                'kind', 'visitor',
                'isSurvivor', ('v:' || lower(btrim(COALESCE(v_ref->>'fullName', ''))) || ':' || COALESCE(lower(v_unit_id::text), 'none')) = v_surviving_key,
                'memberId', NULL,
                'fullName', btrim(COALESCE(v_ref->>'fullName', 'Visitor')),
                'preferredName', NULL,
                'unitId', v_unit_id,
                'unitName', COALESCE((SELECT unit_name FROM public.stake_units WHERE id = v_unit_id), 'Visitor'),
                'classification', 'visitor',
                'phoneNumber', NULL,
                'email', NULL,
                'memberNumber', NULL,
                'activeAttendanceCount', (
                    SELECT COUNT(*)::INT
                    FROM public.session_visitors sv
                    WHERE sv.is_voided = FALSE
                      AND lower(btrim(sv.full_name)) = lower(btrim(COALESCE(v_ref->>'fullName', '')))
                      AND (v_unit_id IS NULL OR sv.inviting_unit_id = v_unit_id)
                ),
                'voidedAttendanceCount', (
                    SELECT COUNT(*)::INT
                    FROM public.session_visitors sv
                    WHERE sv.is_voided = TRUE
                      AND lower(btrim(sv.full_name)) = lower(btrim(COALESCE(v_ref->>'fullName', '')))
                      AND (v_unit_id IS NULL OR sv.inviting_unit_id = v_unit_id)
                )
            );
        ELSE
            RAISE EXCEPTION 'Invalid participant reference kind.';
        END IF;
    END LOOP;

    -- Collect all relevant session IDs across all selected participants
    WITH matched_records AS (
        SELECT ar.session_id,
               ar.is_voided,
               'm:' || lower(ar.member_id::text) AS ref_key,
               ar.selected_class,
               ar.additional_classes,
               ar.is_manual_adjustment,
               ar.correction_id,
               ar.id AS record_id,
               'member_attendance'::TEXT AS record_type,
               ar.recorded_unit_id AS unit_id
        FROM public.attendance_records ar
        WHERE ar.member_id = ANY(v_member_ids)
        UNION ALL
        SELECT sv.session_id,
               sv.is_voided,
               'v:' || lower(btrim(sv.full_name)) || ':' || COALESCE(lower(sv.inviting_unit_id::text), 'none') AS ref_key,
               sv.selected_class,
               NULL::TEXT[] AS additional_classes,
               FALSE AS is_manual_adjustment,
               sv.correction_id,
               sv.id AS record_id,
               'visitor_attendance'::TEXT AS record_type,
               sv.inviting_unit_id AS unit_id
        FROM public.session_visitors sv
        WHERE EXISTS (
            SELECT 1
            FROM jsonb_array_elements(v_visitor_clauses) vc
            WHERE lower(btrim(sv.full_name)) = lower(btrim(COALESCE(vc->>'fullName', '')))
              AND (
                  NULLIF(btrim(COALESCE(vc->>'unitId', '')), '') IS NULL
                  OR sv.inviting_unit_id = (vc->>'unitId')::UUID
              )
        )
    )
    SELECT COALESCE(array_agg(DISTINCT session_id), '{}')
    INTO v_session_ids
    FROM matched_records;

    FOREACH v_session_id IN ARRAY v_session_ids
    LOOP
        WITH matched_session AS (
            SELECT ar.session_id,
                   ar.is_voided,
                   'm:' || lower(ar.member_id::text) AS ref_key,
                   ar.selected_class,
                   ar.additional_classes,
                   ar.is_manual_adjustment,
                   ar.correction_id,
                   ar.id AS record_id,
                   'member_attendance'::TEXT AS record_type,
                   su.unit_name
            FROM public.attendance_records ar
            LEFT JOIN public.stake_units su ON su.id = ar.recorded_unit_id
            WHERE ar.session_id = v_session_id
              AND ar.member_id = ANY(v_member_ids)
            UNION ALL
            SELECT sv.session_id,
                   sv.is_voided,
                   'v:' || lower(btrim(sv.full_name)) || ':' || COALESCE(lower(sv.inviting_unit_id::text), 'none') AS ref_key,
                   sv.selected_class,
                   NULL::TEXT[] AS additional_classes,
                   FALSE AS is_manual_adjustment,
                   sv.correction_id,
                   sv.id AS record_id,
                   'visitor_attendance'::TEXT AS record_type,
                   COALESCE(su.unit_name, 'Visitor') AS unit_name
            FROM public.session_visitors sv
            LEFT JOIN public.stake_units su ON su.id = sv.inviting_unit_id
            WHERE sv.session_id = v_session_id
              AND EXISTS (
                  SELECT 1
                  FROM jsonb_array_elements(v_visitor_clauses) vc
                  WHERE lower(btrim(sv.full_name)) = lower(btrim(COALESCE(vc->>'fullName', '')))
                    AND (
                        NULLIF(btrim(COALESCE(vc->>'unitId', '')), '') IS NULL
                        OR sv.inviting_unit_id = (vc->>'unitId')::UUID
                    )
              )
        )
        SELECT s.id,
               s.session_title,
               s.session_date,
               a.title AS activity_title,
               BOOL_OR(ms.ref_key = v_surviving_key AND ms.is_voided = FALSE) AS has_active_surv,
               BOOL_OR(ms.ref_key <> v_surviving_key AND ms.is_voided = FALSE) AS has_active_dup,
               BOOL_OR(ms.is_voided = TRUE) AS has_voided,
               MAX(CASE WHEN ms.ref_key = v_surviving_key AND ms.is_voided = FALSE THEN ms.selected_class END) AS surv_class,
               COALESCE(array_agg(DISTINCT ms.selected_class) FILTER (WHERE ms.is_voided = FALSE AND ms.selected_class IS NOT NULL), '{}') AS active_classes
        INTO v_surv_rec
        FROM public.activity_sessions s
        JOIN public.activities a ON a.id = s.activity_id
        JOIN matched_session ms ON ms.session_id = s.id
        WHERE s.id = v_session_id
        GROUP BY s.id, s.session_title, s.session_date, a.title;

        IF NOT v_surv_rec.has_active_surv AND NOT v_surv_rec.has_active_dup AND v_surv_rec.has_voided THEN
            v_voided_untouched := v_voided_untouched + 1;
            v_action_label := 'preserve_voided';
        ELSIF v_surv_rec.has_active_surv AND v_surv_rec.has_active_dup THEN
            v_surv_visits := v_surv_visits + 1;
            v_dup_visits := v_dup_visits + 1;
            v_overlapping_sessions := v_overlapping_sessions + 1;
            v_projected_distinct_visits := v_projected_distinct_visits + 1;
            IF COALESCE(array_length(v_surv_rec.active_classes, 1), 0) > 1 THEN
                v_multiclass_preserved := v_multiclass_preserved + 1;
                v_action_label := 'merge_multiclass_session';
            ELSE
                v_same_session_dedup := v_same_session_dedup + 1;
                v_action_label := 'deduplicate_same_session';
            END IF;
        ELSIF v_surv_rec.has_active_surv THEN
            v_surv_visits := v_surv_visits + 1;
            v_projected_distinct_visits := v_projected_distinct_visits + 1;
            v_action_label := 'retain_survivor';
        ELSE
            v_dup_visits := v_dup_visits + 1;
            v_transferred_visits := v_transferred_visits + 1;
            v_projected_distinct_visits := v_projected_distinct_visits + 1;
            v_action_label := 'transfer_to_survivor';
        END IF;

        IF v_surv_rec.has_active_surv OR v_surv_rec.has_active_dup THEN
            v_monthly_periods := array_append(
                v_monthly_periods,
                to_char(v_surv_rec.session_date, 'YYYY-MM')
            );
        END IF;

        IF v_surv_rec.active_classes IS NOT NULL THEN
            SELECT COALESCE(array_agg(DISTINCT cls), '{}')
            INTO v_projected_classes
            FROM unnest(v_projected_classes || v_surv_rec.active_classes) cls;
        END IF;

        v_session_rows := v_session_rows || jsonb_build_object(
            'sessionId', v_surv_rec.id,
            'sessionTitle', v_surv_rec.session_title,
            'sessionDate', v_surv_rec.session_date,
            'activityTitle', v_surv_rec.activity_title,
            'hasSurvivingRecord', COALESCE(v_surv_rec.has_active_surv, FALSE),
            'hasDuplicateRecord', COALESCE(v_surv_rec.has_active_dup, FALSE),
            'hasVoidedRecord', COALESCE(v_surv_rec.has_voided, FALSE),
            'classesInSession', COALESCE(v_surv_rec.active_classes, '{}'),
            'reconciliationOutcome', v_action_label
        );
    END LOOP;

    SELECT COALESCE(
        jsonb_agg(
            jsonb_build_object(
                'reportId', r.id,
                'reportTitle', r.report_title,
                'reportingYear', r.reporting_year,
                'reportingMonth', r.reporting_month,
                'version', r.version
            )
        ),
        '[]'::jsonb
    )
    INTO v_affected_reports
    FROM public.gathering_place_monthly_reports r
    WHERE r.status = 'approved'
      AND (to_char(make_date(r.reporting_year, r.reporting_month, 1), 'YYYY-MM') = ANY(v_monthly_periods))
      AND (array_length(v_all_unit_ids, 1) IS NULL OR r.unit_ids && v_all_unit_ids);

    RETURN jsonb_build_object(
        'participants', v_participants,
        'sessions', v_session_rows,
        'affectedApprovedReports', v_affected_reports,
        'summary', jsonb_build_object(
            'survivingCurrentVisits', v_surv_visits,
            'duplicateCurrentVisits', v_dup_visits,
            'overlappingSessionsCount', v_overlapping_sessions,
            'sameSessionDeduplicatedCount', v_same_session_dedup,
            'multiclassConsolidatedCount', v_multiclass_preserved,
            'validTransferredVisitsCount', v_transferred_visits,
            'voidedUntouchedCount', v_voided_untouched,
            'projectedDistinctVisits', v_projected_distinct_visits,
            'projectedClasses', COALESCE(v_projected_classes, '{}')
        )
    );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.rpc_preview_participant_merge(JSONB, JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_preview_participant_merge(JSONB, JSONB) TO authenticated;

-- ----------------------------------------------------------------------------
-- PART 8: ATOMIC CONCURRENCY-SAFE MERGE EXECUTION RPC
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.rpc_execute_participant_merge(
    p_surviving_ref JSONB,
    p_duplicate_refs JSONB,
    p_field_selections JSONB,
    p_reason TEXT,
    p_source TEXT DEFAULT 'user_submitted',
    p_duplicate_case_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_caller_id UUID := auth.uid();
    v_caller_role TEXT;
    v_is_stake_wide BOOLEAN;
    v_clean_reason TEXT;
    v_merge_event_id UUID := gen_random_uuid();
    v_now TIMESTAMPTZ := timezone('utc'::text, now());
    v_all_member_ids UUID[] := '{}';
    v_dup_member_ids UUID[] := '{}';
    v_all_unit_ids UUID[] := '{}';
    v_affected_report_ids UUID[] := '{}';
    v_surv_member RECORD;
    v_dup_member RECORD;
    v_ref JSONB;
    v_unit_id UUID;
    v_lock_key TEXT;
    v_surv_member_id UUID := NULL;
    v_surv_type TEXT;
    v_surv_before JSONB := '{}'::jsonb;
    v_surv_after JSONB := '{}'::jsonb;
    v_merged_snapshots JSONB := '[]'::jsonb;
    v_final_name TEXT;
    v_final_pref_name TEXT;
    v_final_unit_id UUID;
    v_final_classification TEXT;
    v_final_phone TEXT;
    v_final_email TEXT;
    v_final_member_number TEXT;
    v_final_gender TEXT;
    v_dup_att RECORD;
    v_existing_surv_att RECORD;
    v_merged_classes TEXT[];
    v_dup_vis RECORD;
    v_new_att_id UUID;
    v_surv_vis RECORD;
    v_monthly_periods TEXT[] := '{}';
    v_report_rec RECORD;
    v_transferred_count INT := 0;
    v_dedup_count INT := 0;
    v_multiclass_count INT := 0;
    v_visitor_converted_count INT := 0;
    v_voided_preserved_count INT := 0;
    v_projected_visits INT := 0;
    v_fingerprint TEXT;
BEGIN
    IF v_caller_id IS NULL THEN
        RAISE EXCEPTION 'Authentication required.';
    END IF;

    IF NOT public.can_merge_duplicate_participants(v_caller_id) THEN
        RAISE EXCEPTION 'Permission denied. Your role is not authorized to merge duplicate participant records.';
    END IF;

    v_clean_reason := NULLIF(btrim(COALESCE(p_reason, '')), '');
    IF v_clean_reason IS NULL OR char_length(v_clean_reason) < 5 THEN
        RAISE EXCEPTION 'A mandatory reason (minimum 5 characters) is required to merge participants.';
    END IF;

    IF p_source NOT IN ('system_suggested', 'user_submitted') THEN
        RAISE EXCEPTION 'Invalid duplicate source: %.', p_source;
    END IF;

    IF p_surviving_ref IS NULL OR p_duplicate_refs IS NULL OR jsonb_array_length(p_duplicate_refs) < 1 THEN
        RAISE EXCEPTION 'At least two participant records (one surviving and one or more duplicates) are required.';
    END IF;

    SELECT role_name INTO v_caller_role
    FROM public.user_roles
    WHERE user_id = v_caller_id
    ORDER BY CASE role_name
        WHEN 'system_admin' THEN 1
        WHEN 'stake_presidency' THEN 2
        WHEN 'ysa_leader' THEN 3
        ELSE 4
    END
    LIMIT 1;

    v_is_stake_wide := public.is_stake_wide_duplicate_reader(v_caller_id);

    -- Collect member IDs & validate unit scope across all records
    IF (p_surviving_ref->>'kind') = 'member' THEN
        v_surv_member_id := (p_surviving_ref->>'memberId')::UUID;
        v_all_member_ids := array_append(v_all_member_ids, v_surv_member_id);
        v_surv_type := 'member';
    ELSIF (p_surviving_ref->>'kind') = 'visitor' THEN
        v_surv_type := 'visitor';
    ELSE
        RAISE EXCEPTION 'Invalid surviving participant type.';
    END IF;

    FOR v_ref IN SELECT * FROM jsonb_array_elements(p_duplicate_refs)
    LOOP
        IF (v_ref->>'kind') = 'member' THEN
            IF (v_ref->>'memberId')::UUID = v_surv_member_id THEN
                RAISE EXCEPTION 'Surviving participant cannot also be listed as a duplicate record.';
            END IF;
            IF NOT ((v_ref->>'memberId')::UUID = ANY(v_all_member_ids)) THEN
                v_all_member_ids := array_append(v_all_member_ids, (v_ref->>'memberId')::UUID);
                v_dup_member_ids := array_append(v_dup_member_ids, (v_ref->>'memberId')::UUID);
            END IF;
        ELSIF (v_ref->>'kind') <> 'visitor' THEN
            RAISE EXCEPTION 'Invalid duplicate participant kind.';
        END IF;
    END LOOP;

    -- Acquire deterministic advisory lock to prevent concurrent conflicting merges
    v_fingerprint := public.fn_compute_duplicate_fingerprint(jsonb_build_array(p_surviving_ref) || p_duplicate_refs);
    v_lock_key := 'ysaams_merge_' || COALESCE(v_surv_member_id::text, v_fingerprint);
    PERFORM pg_advisory_xact_lock(hashtext(v_lock_key));

    -- Lock all involved member rows in deterministic ascending UUID order to avoid deadlocks
    IF array_length(v_all_member_ids, 1) > 0 THEN
        FOR v_dup_member IN
            SELECT m.*
            FROM public.members m
            WHERE m.id = ANY(v_all_member_ids)
            ORDER BY m.id ASC
            FOR UPDATE
        LOOP
            IF v_dup_member.is_merged THEN
                RAISE EXCEPTION 'Concurrent merge conflict: Participant "%" (%) has already been merged.',
                    v_dup_member.full_name, v_dup_member.id;
            END IF;

            IF NOT v_is_stake_wide AND NOT EXISTS (
                SELECT 1 FROM public.get_user_assigned_units(v_caller_id) uau
                WHERE uau.unit_id = v_dup_member.home_unit_id
            ) THEN
                RAISE EXCEPTION 'Permission denied: Participant "%" falls outside your authorized unit scope.',
                    v_dup_member.full_name;
            END IF;

            IF NOT (v_dup_member.home_unit_id = ANY(v_all_unit_ids)) THEN
                v_all_unit_ids := array_append(v_all_unit_ids, v_dup_member.home_unit_id);
            END IF;
        END LOOP;
    END IF;

    -- Resolve target merged identity fields from p_field_selections
    v_final_name := NULLIF(btrim(COALESCE(p_field_selections->>'fullName', '')), '');
    v_final_pref_name := NULLIF(btrim(COALESCE(p_field_selections->>'preferredName', '')), '');
    v_final_unit_id := NULLIF(btrim(COALESCE(p_field_selections->>'homeUnitId', '')), '')::UUID;
    v_final_classification := COALESCE(NULLIF(btrim(COALESCE(p_field_selections->>'classification', '')), ''), 'member');
    v_final_phone := NULLIF(btrim(COALESCE(p_field_selections->>'phoneNumber', '')), '');
    v_final_email := NULLIF(btrim(COALESCE(p_field_selections->>'email', '')), '');
    v_final_member_number := NULLIF(btrim(COALESCE(p_field_selections->>'memberNumber', '')), '');
    v_final_gender := NULLIF(btrim(COALESCE(p_field_selections->>'gender', '')), '');

    IF v_final_classification NOT IN ('member', 'visitor') THEN
        RAISE EXCEPTION 'Invalid target membership classification: %.', v_final_classification;
    END IF;

    IF v_final_unit_id IS NOT NULL THEN
        IF NOT EXISTS (SELECT 1 FROM public.stake_units WHERE id = v_final_unit_id AND is_active = TRUE) THEN
            RAISE EXCEPTION 'Selected target Ward/Branch does not exist or is inactive.';
        END IF;
        IF NOT v_is_stake_wide AND NOT EXISTS (
            SELECT 1 FROM public.get_user_assigned_units(v_caller_id) uau WHERE uau.unit_id = v_final_unit_id
        ) THEN
            RAISE EXCEPTION 'Permission denied: Target Ward/Branch falls outside your authorized unit scope.';
        END IF;
        IF NOT (v_final_unit_id = ANY(v_all_unit_ids)) THEN
            v_all_unit_ids := array_append(v_all_unit_ids, v_final_unit_id);
        END IF;
    END IF;

    -- Validate scope for visitor refs
    FOR v_ref IN SELECT * FROM jsonb_array_elements(jsonb_build_array(p_surviving_ref) || p_duplicate_refs)
    LOOP
        IF (v_ref->>'kind') = 'visitor' THEN
            v_unit_id := public.fn_resolve_participant_ref_unit(v_ref);
            IF NOT v_is_stake_wide AND (v_unit_id IS NULL OR NOT EXISTS (
                SELECT 1 FROM public.get_user_assigned_units(v_caller_id) uau WHERE uau.unit_id = v_unit_id
            )) THEN
                RAISE EXCEPTION 'Permission denied: Visitor record falls outside your authorized unit scope.';
            END IF;
            IF v_unit_id IS NOT NULL AND NOT (v_unit_id = ANY(v_all_unit_ids)) THEN
                v_all_unit_ids := array_append(v_all_unit_ids, v_unit_id);
            END IF;
        END IF;
    END LOOP;

    -- If surviving record is a visitor being promoted to member, or there is a duplicate member while survivor was visitor,
    -- materialize or bind surviving member record.
    IF v_surv_member_id IS NULL AND (v_final_classification = 'member' OR COALESCE(array_length(v_dup_member_ids, 1), 0) > 0) THEN
        IF v_final_name IS NULL OR v_final_unit_id IS NULL THEN
            v_final_name := COALESCE(v_final_name, NULLIF(btrim(COALESCE(p_surviving_ref->>'fullName', '')), ''));
            v_final_unit_id := COALESCE(v_final_unit_id, public.fn_resolve_participant_ref_unit(p_surviving_ref));
        END IF;

        IF v_final_name IS NULL OR v_final_unit_id IS NULL THEN
            RAISE EXCEPTION 'Full name and home Ward/Branch are required to create a surviving member profile.';
        END IF;

        v_surv_before := jsonb_build_object(
            'kind', 'visitor',
            'fullName', p_surviving_ref->>'fullName',
            'unitId', public.fn_resolve_participant_ref_unit(p_surviving_ref)
        );

        INSERT INTO public.members (
            full_name,
            preferred_name,
            gender,
            phone_number,
            email,
            home_unit_id,
            is_active,
            membership_classification
        )
        VALUES (
            v_final_name,
            v_final_pref_name,
            v_final_gender,
            v_final_phone,
            v_final_email,
            v_final_unit_id,
            TRUE,
            v_final_classification
        )
        RETURNING id INTO v_surv_member_id;
        v_surv_type := 'member';
    ELSIF v_surv_member_id IS NOT NULL THEN
        SELECT * INTO v_surv_member FROM public.members WHERE id = v_surv_member_id;
        v_surv_before := to_jsonb(v_surv_member);
        v_final_name := COALESCE(v_final_name, v_surv_member.full_name);
        v_final_unit_id := COALESCE(v_final_unit_id, v_surv_member.home_unit_id);
    ELSE
        v_surv_before := jsonb_build_object(
            'kind', 'visitor',
            'fullName', p_surviving_ref->>'fullName',
            'unitId', public.fn_resolve_participant_ref_unit(p_surviving_ref)
        );
        v_final_name := COALESCE(v_final_name, btrim(COALESCE(p_surviving_ref->>'fullName', 'Visitor')));
        v_final_unit_id := COALESCE(v_final_unit_id, public.fn_resolve_participant_ref_unit(p_surviving_ref));
    END IF;

    -- Pre-create merge event row so FK references from attendance_records / members / visitors succeed atomically
    INSERT INTO public.participant_merge_events (
        id,
        duplicate_case_id,
        source,
        initiated_by,
        executed_by,
        executed_by_role,
        reason,
        surviving_participant_type,
        surviving_member_id,
        surviving_snapshot_before,
        surviving_snapshot_after,
        field_selections,
        merged_records_snapshot,
        attendance_reconciliation_summary,
        affected_unit_ids,
        affected_report_ids,
        status
    )
    VALUES (
        v_merge_event_id,
        p_duplicate_case_id,
        p_source,
        v_caller_id,
        v_caller_id,
        COALESCE(v_caller_role, 'authorized_leader'),
        v_clean_reason,
        v_surv_type,
        v_surv_member_id,
        v_surv_before,
        '{}'::jsonb,
        COALESCE(p_field_selections, '{}'::jsonb),
        '[]'::jsonb,
        '{}'::jsonb,
        v_all_unit_ids,
        '{}'::uuid[],
        'applied'
    );

    -- Snapshot and deactivate duplicate member records FIRST (clearing member_number only if transferring to survivor)
    IF array_length(v_dup_member_ids, 1) > 0 THEN
        FOR v_dup_member IN
            SELECT m.*, su.unit_name
            FROM public.members m
            LEFT JOIN public.stake_units su ON su.id = m.home_unit_id
            WHERE m.id = ANY(v_dup_member_ids)
        LOOP
            v_merged_snapshots := v_merged_snapshots || jsonb_build_object(
                'kind', 'member',
                'id', v_dup_member.id,
                'fullName', v_dup_member.full_name,
                'preferredName', v_dup_member.preferred_name,
                'unitId', v_dup_member.home_unit_id,
                'unitName', v_dup_member.unit_name,
                'classification', v_dup_member.membership_classification,
                'memberNumber', v_dup_member.member_number,
                'phoneNumber', v_dup_member.phone_number,
                'email', v_dup_member.email,
                'gender', v_dup_member.gender,
                'createdAt', v_dup_member.created_at
            );

            UPDATE public.members
            SET is_active = FALSE,
                is_merged = TRUE,
                merged_into_member_id = v_surv_member_id,
                merged_at = v_now,
                merged_by = v_caller_id,
                merge_reason = v_clean_reason,
                merge_event_id = v_merge_event_id,
                member_number = CASE
                    WHEN v_final_member_number IS NOT NULL AND member_number = v_final_member_number THEN NULL
                    ELSE member_number
                END,
                updated_at = v_now
            WHERE id = v_dup_member.id;
        END LOOP;
    END IF;

    -- Apply chosen verified fields onto surviving member record
    IF v_surv_member_id IS NOT NULL THEN
        UPDATE public.members
        SET full_name = v_final_name,
            preferred_name = v_final_pref_name,
            home_unit_id = v_final_unit_id,
            membership_classification = v_final_classification,
            phone_number = COALESCE(v_final_phone, phone_number),
            email = COALESCE(v_final_email, email),
            gender = COALESCE(v_final_gender, gender),
            member_number = COALESCE(v_final_member_number, member_number),
            updated_at = v_now
        WHERE id = v_surv_member_id;

        SELECT * INTO v_surv_member FROM public.members WHERE id = v_surv_member_id;
        v_surv_after := to_jsonb(v_surv_member);
    ELSE
        v_surv_after := jsonb_build_object(
            'kind', 'visitor',
            'fullName', v_final_name,
            'unitId', v_final_unit_id,
            'classification', v_final_classification
        );
    END IF;

    -- Reconcile duplicate member attendance_records into surviving member
    IF array_length(v_dup_member_ids, 1) > 0 AND v_surv_member_id IS NOT NULL THEN
        FOR v_dup_att IN
            SELECT ar.*, s.session_date
            FROM public.attendance_records ar
            JOIN public.activity_sessions s ON s.id = ar.session_id
            WHERE ar.member_id = ANY(v_dup_member_ids)
            ORDER BY ar.check_in_time ASC
            FOR UPDATE OF ar
        LOOP
            IF v_dup_att.is_voided THEN
                -- Preserve voided record strictly as voided (never reactivate)
                v_voided_preserved_count := v_voided_preserved_count + 1;
                INSERT INTO public.participant_merge_attendance_actions (
                    merge_event_id, action_type, session_id,
                    source_attendance_record_id, original_member_id, original_values
                )
                VALUES (
                    v_merge_event_id, 'preserved_voided_record', v_dup_att.session_id,
                    v_dup_att.id, v_dup_att.member_id, to_jsonb(v_dup_att)
                );
                CONTINUE;
            END IF;

            v_monthly_periods := array_append(v_monthly_periods, to_char(v_dup_att.session_date, 'YYYY-MM'));

            -- Check if surviving member already has an active attendance record in this session
            SELECT * INTO v_existing_surv_att
            FROM public.attendance_records
            WHERE session_id = v_dup_att.session_id
              AND member_id = v_surv_member_id
              AND is_voided = FALSE
            FOR UPDATE;

            IF FOUND THEN
                -- Same-session conflict: preserve distinct class if multi-class, and void duplicate so visit is NOT double-counted
                v_dedup_count := v_dedup_count + 1;
                v_merged_classes := COALESCE(v_existing_surv_att.additional_classes, '{}');

                IF v_dup_att.selected_class IS NOT NULL
                   AND btrim(v_dup_att.selected_class) <> ''
                   AND lower(btrim(v_dup_att.selected_class)) <> lower(btrim(COALESCE(v_existing_surv_att.selected_class, '')))
                   AND NOT (lower(btrim(v_dup_att.selected_class)) = ANY(SELECT lower(btrim(c)) FROM unnest(v_merged_classes) c))
                THEN
                    v_merged_classes := array_append(v_merged_classes, btrim(v_dup_att.selected_class));
                END IF;

                IF v_dup_att.additional_classes IS NOT NULL THEN
                    SELECT COALESCE(array_agg(DISTINCT cls), '{}')
                    INTO v_merged_classes
                    FROM unnest(v_merged_classes || v_dup_att.additional_classes) cls
                    WHERE lower(btrim(cls)) <> lower(btrim(COALESCE(v_existing_surv_att.selected_class, '')));
                END IF;

                IF v_merged_classes IS DISTINCT FROM COALESCE(v_existing_surv_att.additional_classes, '{}') THEN
                    UPDATE public.attendance_records
                    SET additional_classes = v_merged_classes
                    WHERE id = v_existing_surv_att.id;
                    v_multiclass_count := v_multiclass_count + 1;
                END IF;

                UPDATE public.attendance_records
                SET is_voided = TRUE,
                    voided_at = v_now,
                    voided_by = v_caller_id,
                    void_reason = 'Deduplicated same-session attendance during participant merge (' || v_merge_event_id || '): ' || v_clean_reason,
                    superseded_by_record_id = v_existing_surv_att.id,
                    merge_event_id = v_merge_event_id
                WHERE id = v_dup_att.id;

                INSERT INTO public.participant_merge_attendance_actions (
                    merge_event_id, action_type, session_id,
                    source_attendance_record_id, target_attendance_record_id,
                    original_member_id, new_member_id, original_values, new_values
                )
                VALUES (
                    v_merge_event_id,
                    CASE WHEN v_merged_classes IS DISTINCT FROM COALESCE(v_existing_surv_att.additional_classes, '{}')
                         THEN 'consolidated_multiclass_same_session'
                         ELSE 'voided_duplicate_same_session' END,
                    v_dup_att.session_id,
                    v_dup_att.id, v_existing_surv_att.id,
                    v_dup_att.member_id, v_surv_member_id,
                    to_jsonb(v_dup_att),
                    jsonb_build_object('surviving_additional_classes', v_merged_classes)
                );
            ELSE
                -- No overlap: reassign active attendance to surviving member while preserving historical recorded_unit_id & selected_class
                v_transferred_count := v_transferred_count + 1;

                UPDATE public.attendance_records
                SET original_member_id = COALESCE(original_member_id, member_id),
                    member_id = v_surv_member_id,
                    merge_event_id = v_merge_event_id
                WHERE id = v_dup_att.id;

                INSERT INTO public.participant_merge_attendance_actions (
                    merge_event_id, action_type, session_id,
                    source_attendance_record_id, target_attendance_record_id,
                    original_member_id, new_member_id, original_values, new_values
                )
                VALUES (
                    v_merge_event_id, 'transferred_member_attendance', v_dup_att.session_id,
                    v_dup_att.id, v_dup_att.id,
                    v_dup_att.member_id, v_surv_member_id,
                    to_jsonb(v_dup_att),
                    jsonb_build_object('member_id', v_surv_member_id, 'recorded_unit_id', v_dup_att.recorded_unit_id)
                );
            END IF;
        END LOOP;
    END IF;

    -- Reconcile duplicate visitor records
    FOR v_ref IN SELECT * FROM jsonb_array_elements(p_duplicate_refs)
    LOOP
        IF (v_ref->>'kind') = 'visitor' THEN
            v_unit_id := public.fn_resolve_participant_ref_unit(v_ref);

            v_merged_snapshots := v_merged_snapshots || jsonb_build_object(
                'kind', 'visitor',
                'fullName', btrim(COALESCE(v_ref->>'fullName', '')),
                'unitId', v_unit_id
            );

            FOR v_dup_vis IN
                SELECT sv.*, s.session_date
                FROM public.session_visitors sv
                JOIN public.activity_sessions s ON s.id = sv.session_id
                WHERE lower(btrim(sv.full_name)) = lower(btrim(COALESCE(v_ref->>'fullName', '')))
                  AND (v_unit_id IS NULL OR sv.inviting_unit_id = v_unit_id)
                ORDER BY sv.created_at ASC
                FOR UPDATE OF sv
            LOOP
                IF v_dup_vis.is_voided THEN
                    v_voided_preserved_count := v_voided_preserved_count + 1;
                    INSERT INTO public.participant_merge_attendance_actions (
                        merge_event_id, action_type, session_id,
                        source_session_visitor_id, original_values
                    )
                    VALUES (
                        v_merge_event_id, 'preserved_voided_record', v_dup_vis.session_id,
                        v_dup_vis.id, to_jsonb(v_dup_vis)
                    );
                    CONTINUE;
                END IF;

                v_monthly_periods := array_append(v_monthly_periods, to_char(v_dup_vis.session_date, 'YYYY-MM'));

                IF v_surv_member_id IS NOT NULL THEN
                    SELECT * INTO v_existing_surv_att
                    FROM public.attendance_records
                    WHERE session_id = v_dup_vis.session_id
                      AND member_id = v_surv_member_id
                      AND is_voided = FALSE
                    FOR UPDATE;

                    IF FOUND THEN
                        v_dedup_count := v_dedup_count + 1;
                        v_merged_classes := COALESCE(v_existing_surv_att.additional_classes, '{}');
                        IF v_dup_vis.selected_class IS NOT NULL
                           AND btrim(v_dup_vis.selected_class) <> ''
                           AND lower(btrim(v_dup_vis.selected_class)) <> lower(btrim(COALESCE(v_existing_surv_att.selected_class, '')))
                           AND NOT (lower(btrim(v_dup_vis.selected_class)) = ANY(SELECT lower(btrim(c)) FROM unnest(v_merged_classes) c))
                        THEN
                            v_merged_classes := array_append(v_merged_classes, btrim(v_dup_vis.selected_class));
                            UPDATE public.attendance_records
                            SET additional_classes = v_merged_classes
                            WHERE id = v_existing_surv_att.id;
                            v_multiclass_count := v_multiclass_count + 1;
                        END IF;

                        UPDATE public.session_visitors
                        SET is_voided = TRUE,
                            voided_at = v_now,
                            voided_by = v_caller_id,
                            void_reason = 'Merged visitor into surviving participant (' || v_merge_event_id || '): ' || v_clean_reason,
                            merged_into_member_id = v_surv_member_id,
                            merged_at = v_now,
                            merged_by = v_caller_id,
                            merge_event_id = v_merge_event_id
                        WHERE id = v_dup_vis.id;

                        INSERT INTO public.participant_merge_attendance_actions (
                            merge_event_id, action_type, session_id,
                            target_attendance_record_id, source_session_visitor_id,
                            new_member_id, original_values, new_values
                        )
                        VALUES (
                            v_merge_event_id, 'voided_duplicate_same_session', v_dup_vis.session_id,
                            v_existing_surv_att.id, v_dup_vis.id,
                            v_surv_member_id, to_jsonb(v_dup_vis),
                            jsonb_build_object('surviving_additional_classes', v_merged_classes)
                        );
                    ELSE
                        v_visitor_converted_count := v_visitor_converted_count + 1;
                        INSERT INTO public.attendance_records (
                            session_id,
                            member_id,
                            recorded_unit_id,
                            selected_class,
                            check_in_time,
                            is_manual_adjustment,
                            merge_event_id
                        )
                        VALUES (
                            v_dup_vis.session_id,
                            v_surv_member_id,
                            COALESCE(v_dup_vis.inviting_unit_id, v_final_unit_id),
                            v_dup_vis.selected_class,
                            v_dup_vis.created_at,
                            TRUE,
                            v_merge_event_id
                        )
                        RETURNING id INTO v_new_att_id;

                        UPDATE public.session_visitors
                        SET is_voided = TRUE,
                            voided_at = v_now,
                            voided_by = v_caller_id,
                            void_reason = 'Converted visitor attendance to surviving member via merge (' || v_merge_event_id || ')',
                            merged_into_member_id = v_surv_member_id,
                            merged_at = v_now,
                            merged_by = v_caller_id,
                            merge_event_id = v_merge_event_id
                        WHERE id = v_dup_vis.id;

                        INSERT INTO public.participant_merge_attendance_actions (
                            merge_event_id, action_type, session_id,
                            target_attendance_record_id, source_session_visitor_id,
                            new_member_id, original_values, new_values
                        )
                        VALUES (
                            v_merge_event_id, 'converted_visitor_to_member_attendance', v_dup_vis.session_id,
                            v_new_att_id, v_dup_vis.id,
                            v_surv_member_id, to_jsonb(v_dup_vis),
                            jsonb_build_object('new_attendance_record_id', v_new_att_id, 'member_id', v_surv_member_id)
                        );
                    END IF;
                ELSE
                    -- Visitor-only merge (surviving record remains a visitor identity)
                    SELECT * INTO v_surv_vis
                    FROM public.session_visitors
                    WHERE session_id = v_dup_vis.session_id
                      AND is_voided = FALSE
                      AND lower(btrim(full_name)) = lower(v_final_name)
                      AND (v_final_unit_id IS NULL OR inviting_unit_id = v_final_unit_id)
                    LIMIT 1;

                    IF FOUND THEN
                        v_dedup_count := v_dedup_count + 1;
                        UPDATE public.session_visitors
                        SET is_voided = TRUE,
                            voided_at = v_now,
                            voided_by = v_caller_id,
                            void_reason = 'Deduplicated visitor same-session attendance during merge (' || v_merge_event_id || ')',
                            merge_event_id = v_merge_event_id
                        WHERE id = v_dup_vis.id;

                        INSERT INTO public.participant_merge_attendance_actions (
                            merge_event_id, action_type, session_id,
                            source_session_visitor_id, original_values
                        )
                        VALUES (
                            v_merge_event_id, 'voided_duplicate_visitor_same_session', v_dup_vis.session_id,
                            v_dup_vis.id, to_jsonb(v_dup_vis)
                        );
                    ELSE
                        v_transferred_count := v_transferred_count + 1;
                        UPDATE public.session_visitors
                        SET original_full_name = COALESCE(original_full_name, full_name),
                            original_inviting_unit_id = COALESCE(original_inviting_unit_id, inviting_unit_id),
                            full_name = v_final_name,
                            inviting_unit_id = COALESCE(v_final_unit_id, inviting_unit_id),
                            merge_event_id = v_merge_event_id
                        WHERE id = v_dup_vis.id;

                        INSERT INTO public.participant_merge_attendance_actions (
                            merge_event_id, action_type, session_id,
                            source_session_visitor_id, original_values, new_values
                        )
                        VALUES (
                            v_merge_event_id, 'consolidated_visitor_attendance', v_dup_vis.session_id,
                            v_dup_vis.id, to_jsonb(v_dup_vis),
                            jsonb_build_object('full_name', v_final_name, 'inviting_unit_id', COALESCE(v_final_unit_id, v_dup_vis.inviting_unit_id))
                        );
                    END IF;
                END IF;
            END LOOP;
        END IF;
    END LOOP;

    -- Also handle if surviving member already had visitor records or converted periods
    IF v_surv_member_id IS NOT NULL THEN
        SELECT COUNT(DISTINCT session_id)::INT INTO v_projected_visits
        FROM public.attendance_records
        WHERE member_id = v_surv_member_id
          AND is_voided = FALSE;
    ELSE
        SELECT COUNT(DISTINCT session_id)::INT INTO v_projected_visits
        FROM public.session_visitors
        WHERE lower(btrim(full_name)) = lower(v_final_name)
          AND (v_final_unit_id IS NULL OR inviting_unit_id = v_final_unit_id)
          AND is_voided = FALSE;
    END IF;

    -- Flag affected approved Gathering Place Monthly Reports without modifying immutable snapshots
    FOR v_report_rec IN
        SELECT id
        FROM public.gathering_place_monthly_reports
        WHERE status = 'approved'
          AND (to_char(make_date(reporting_year, reporting_month, 1), 'YYYY-MM') = ANY(v_monthly_periods))
          AND (array_length(v_all_unit_ids, 1) IS NULL OR unit_ids && v_all_unit_ids)
    LOOP
        v_affected_report_ids := array_append(v_affected_report_ids, v_report_rec.id);

        UPDATE public.gathering_place_monthly_reports
        SET has_pending_revision = TRUE,
            revision_trigger_reason = 'Duplicate participant records merged on ' || (timezone('Africa/Lagos', now()))::date || ' (' || v_clean_reason || ')',
            updated_at = v_now
        WHERE id = v_report_rec.id;
    END LOOP;

    -- Update duplicate case status if provided
    IF p_duplicate_case_id IS NOT NULL THEN
        UPDATE public.participant_duplicate_cases
        SET status = 'merged',
            merge_event_id = v_merge_event_id,
            updated_at = v_now
        WHERE id = p_duplicate_case_id;
    END IF;

    -- Populate finalized snapshots on the merge event using transaction-local finalization guard
    PERFORM set_config('ysa.finalizing_merge_event', 'true', true);

    UPDATE public.participant_merge_events
    SET surviving_snapshot_after = v_surv_after,
        merged_records_snapshot = v_merged_snapshots,
        affected_unit_ids = v_all_unit_ids,
        affected_report_ids = v_affected_report_ids,
        attendance_reconciliation_summary = jsonb_build_object(
            'transferredMemberAttendanceCount', v_transferred_count,
            'convertedVisitorToMemberCount', v_visitor_converted_count,
            'sameSessionDeduplicatedCount', v_dedup_count,
            'multiclassConsolidatedCount', v_multiclass_count,
            'voidedPreservedCount', v_voided_preserved_count,
            'projectedDistinctVisits', v_projected_visits
        )
    WHERE id = v_merge_event_id;

    PERFORM set_config('ysa.finalizing_merge_event', 'false', true);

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
        'PARTICIPANT_DUPLICATE_MERGED',
        v_merge_event_id::text,
        'participant_merge_events',
        'success',
        jsonb_build_object(
            'merge_event_id', v_merge_event_id,
            'source', p_source,
            'surviving_member_id', v_surv_member_id,
            'merged_member_ids', v_dup_member_ids,
            'reason', v_clean_reason,
            'transferred_count', v_transferred_count,
            'visitor_converted_count', v_visitor_converted_count,
            'dedup_count', v_dedup_count,
            'multiclass_count', v_multiclass_count,
            'affected_report_ids', v_affected_report_ids
        )
    );

    RETURN jsonb_build_object(
        'success', TRUE,
        'mergeEventId', v_merge_event_id,
        'survivingMemberId', v_surv_member_id,
        'projectedDistinctVisits', v_projected_visits,
        'transferredCount', v_transferred_count,
        'visitorConvertedCount', v_visitor_converted_count,
        'deduplicatedCount', v_dedup_count,
        'multiclassConsolidatedCount', v_multiclass_count,
        'affectedReportIds', v_affected_report_ids
    );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.rpc_execute_participant_merge(JSONB, JSONB, JSONB, TEXT, TEXT, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_execute_participant_merge(JSONB, JSONB, JSONB, TEXT, TEXT, UUID) TO authenticated;

-- ----------------------------------------------------------------------------
-- PART 9: CONTROLLED MERGE REVERSAL RPC (PRESERVES SUBSEQUENT ATTENDANCE)
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.rpc_reverse_participant_merge(
    p_merge_event_id UUID,
    p_reason TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_caller_id UUID := auth.uid();
    v_event RECORD;
    v_clean_reason TEXT;
    v_now TIMESTAMPTZ := timezone('utc'::text, now());
    v_snap JSONB;
    v_act RECORD;
    v_restored_members INT := 0;
    v_restored_attendance INT := 0;
    v_report_id UUID;
BEGIN
    IF v_caller_id IS NULL THEN
        RAISE EXCEPTION 'Authentication required.';
    END IF;

    IF NOT public.is_stake_wide_leader(v_caller_id) THEN
        RAISE EXCEPTION 'Permission denied. Only System Administrators or Stake Presidency may reverse a participant merge.';
    END IF;

    v_clean_reason := NULLIF(btrim(COALESCE(p_reason, '')), '');
    IF v_clean_reason IS NULL OR char_length(v_clean_reason) < 5 THEN
        RAISE EXCEPTION 'A mandatory reason (minimum 5 characters) is required to reverse a merge.';
    END IF;

    SELECT * INTO v_event
    FROM public.participant_merge_events
    WHERE id = p_merge_event_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Merge event (%) not found.', p_merge_event_id;
    END IF;

    IF v_event.status = 'reversed' THEN
        RAISE EXCEPTION 'This merge event has already been reversed.';
    END IF;

    -- 1A. Restore survivor's original pre-merge fields FIRST so any transferred unique member_number is freed
    IF v_event.surviving_member_id IS NOT NULL AND (v_event.surviving_snapshot_before ? 'id') THEN
        UPDATE public.members
        SET full_name = COALESCE(v_event.surviving_snapshot_before->>'full_name', full_name),
            preferred_name = v_event.surviving_snapshot_before->>'preferred_name',
            home_unit_id = COALESCE((v_event.surviving_snapshot_before->>'home_unit_id')::UUID, home_unit_id),
            membership_classification = COALESCE(v_event.surviving_snapshot_before->>'membership_classification', membership_classification),
            phone_number = v_event.surviving_snapshot_before->>'phone_number',
            email = v_event.surviving_snapshot_before->>'email',
            gender = v_event.surviving_snapshot_before->>'gender',
            member_number = CASE
                WHEN NULLIF(btrim(COALESCE(v_event.surviving_snapshot_before->>'member_number', '')), '') IS NULL THEN NULL
                WHEN NOT EXISTS (
                    SELECT 1 FROM public.members m2
                    WHERE m2.member_number = v_event.surviving_snapshot_before->>'member_number'
                      AND m2.id <> v_event.surviving_member_id
                )
                THEN v_event.surviving_snapshot_before->>'member_number'
                ELSE member_number
            END,
            updated_at = v_now
        WHERE id = v_event.surviving_member_id;
    END IF;

    -- 1B. Restore merged member identities (never deleting subsequent records)
    FOR v_snap IN SELECT * FROM jsonb_array_elements(v_event.merged_records_snapshot)
    LOOP
        IF (v_snap->>'kind') = 'member' THEN
            UPDATE public.members
            SET is_active = TRUE,
                is_merged = FALSE,
                merged_into_member_id = NULL,
                merged_at = NULL,
                merged_by = NULL,
                merge_reason = NULL,
                merge_event_id = NULL,
                member_number = CASE
                    WHEN NULLIF(btrim(COALESCE(v_snap->>'memberNumber', '')), '') IS NOT NULL
                         AND NOT EXISTS (
                             SELECT 1 FROM public.members m2
                             WHERE m2.member_number = v_snap->>'memberNumber'
                               AND m2.id <> (v_snap->>'id')::UUID
                         )
                    THEN v_snap->>'memberNumber'
                    ELSE member_number
                END,
                updated_at = v_now
            WHERE id = (v_snap->>'id')::UUID;
            v_restored_members := v_restored_members + 1;
        END IF;
    END LOOP;

    -- 2. Reverse attendance actions created specifically by this merge_event_id
    -- (Subsequent valid attendance records created AFTER the merge are completely untouched!)
    FOR v_act IN
        SELECT *
        FROM public.participant_merge_attendance_actions
        WHERE merge_event_id = p_merge_event_id
        ORDER BY created_at DESC
    LOOP
        IF v_act.action_type = 'transferred_member_attendance' THEN
            UPDATE public.attendance_records
            SET member_id = v_act.original_member_id,
                original_member_id = NULL,
                merge_event_id = NULL
            WHERE id = v_act.source_attendance_record_id
              AND merge_event_id = p_merge_event_id;
            v_restored_attendance := v_restored_attendance + 1;

        ELSIF v_act.action_type IN ('voided_duplicate_same_session', 'consolidated_multiclass_same_session') THEN
            IF v_act.source_attendance_record_id IS NOT NULL THEN
                UPDATE public.attendance_records
                SET is_voided = FALSE,
                    voided_at = NULL,
                    voided_by = NULL,
                    void_reason = NULL,
                    superseded_by_record_id = NULL,
                    merge_event_id = NULL
                WHERE id = v_act.source_attendance_record_id
                  AND merge_event_id = p_merge_event_id;
                v_restored_attendance := v_restored_attendance + 1;
            ELSIF v_act.source_session_visitor_id IS NOT NULL THEN
                UPDATE public.session_visitors
                SET is_voided = FALSE,
                    voided_at = NULL,
                    voided_by = NULL,
                    void_reason = NULL,
                    merged_into_member_id = NULL,
                    merged_at = NULL,
                    merged_by = NULL,
                    merge_event_id = NULL
                WHERE id = v_act.source_session_visitor_id
                  AND merge_event_id = p_merge_event_id;
                v_restored_attendance := v_restored_attendance + 1;
            END IF;

            -- Clear merged additional_classes from surviving row if present
            IF v_act.target_attendance_record_id IS NOT NULL THEN
                UPDATE public.attendance_records
                SET additional_classes = NULLIF(
                    ARRAY(
                        SELECT c FROM unnest(COALESCE(additional_classes, '{}')) c
                        WHERE c IS DISTINCT FROM (v_act.original_values->>'selected_class')
                    ),
                    '{}'
                )
                WHERE id = v_act.target_attendance_record_id;
            END IF;

        ELSIF v_act.action_type = 'converted_visitor_to_member_attendance' THEN
            -- Void the synthetic member attendance row created during merge & unvoid original visitor row
            UPDATE public.attendance_records
            SET is_voided = TRUE,
                voided_at = v_now,
                voided_by = v_caller_id,
                void_reason = 'Reversed merge event (' || p_merge_event_id || '): ' || v_clean_reason
            WHERE id = v_act.target_attendance_record_id
              AND merge_event_id = p_merge_event_id;

            UPDATE public.session_visitors
            SET is_voided = FALSE,
                voided_at = NULL,
                voided_by = NULL,
                void_reason = NULL,
                merged_into_member_id = NULL,
                merged_at = NULL,
                merged_by = NULL,
                merge_event_id = NULL
            WHERE id = v_act.source_session_visitor_id
              AND merge_event_id = p_merge_event_id;
            v_restored_attendance := v_restored_attendance + 1;

        ELSIF v_act.action_type = 'consolidated_visitor_attendance' THEN
            UPDATE public.session_visitors
            SET full_name = COALESCE(original_full_name, full_name),
                inviting_unit_id = COALESCE(original_inviting_unit_id, inviting_unit_id),
                original_full_name = NULL,
                original_inviting_unit_id = NULL,
                merge_event_id = NULL
            WHERE id = v_act.source_session_visitor_id
              AND merge_event_id = p_merge_event_id;
            v_restored_attendance := v_restored_attendance + 1;

        ELSIF v_act.action_type = 'voided_duplicate_visitor_same_session' THEN
            UPDATE public.session_visitors
            SET is_voided = FALSE,
                voided_at = NULL,
                voided_by = NULL,
                void_reason = NULL,
                merge_event_id = NULL
            WHERE id = v_act.source_session_visitor_id
              AND merge_event_id = p_merge_event_id;
            v_restored_attendance := v_restored_attendance + 1;
        END IF;
    END LOOP;

    -- Mark merge event reversed & restore duplicate case status
    UPDATE public.participant_merge_events
    SET status = 'reversed',
        reversed_by = v_caller_id,
        reversed_at = v_now,
        reversal_reason = v_clean_reason
    WHERE id = p_merge_event_id;

    IF v_event.duplicate_case_id IS NOT NULL THEN
        UPDATE public.participant_duplicate_cases
        SET status = 'reversed',
            updated_at = v_now
        WHERE id = v_event.duplicate_case_id;
    END IF;

    -- Flag previously affected approved reports for revision
    FOREACH v_report_id IN ARRAY COALESCE(v_event.affected_report_ids, '{}')
    LOOP
        UPDATE public.gathering_place_monthly_reports
        SET has_pending_revision = TRUE,
            revision_trigger_reason = 'Participant merge reversed on ' || (timezone('Africa/Lagos', now()))::date || ' (' || v_clean_reason || ')',
            updated_at = v_now
        WHERE id = v_report_id
          AND status = 'approved';
    END LOOP;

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
        'PARTICIPANT_MERGE_REVERSED',
        p_merge_event_id::text,
        'participant_merge_events',
        'success',
        jsonb_build_object(
            'reason', v_clean_reason,
            'restored_members', v_restored_members,
            'restored_attendance', v_restored_attendance
        )
    );

    RETURN jsonb_build_object(
        'success', TRUE,
        'mergeEventId', p_merge_event_id,
        'status', 'reversed',
        'restoredMembersCount', v_restored_members,
        'restoredAttendanceCount', v_restored_attendance
    );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.rpc_reverse_participant_merge(UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_reverse_participant_merge(UUID, TEXT) TO authenticated;

-- ----------------------------------------------------------------------------
-- PART 10: INDIVIDUAL ANALYTICS MULTI-CLASS & MERGED-IDENTITY UPDATE
-- ----------------------------------------------------------------------------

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
                    'additionalClasses', COALESCE(ar.additional_classes, '{}'),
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
          AND (
              p_class_names IS NULL
              OR array_length(p_class_names, 1) IS NULL
              OR ar.selected_class = ANY(p_class_names)
              OR COALESCE(ar.additional_classes, '{}') && p_class_names
          )
          AND (v_clean_search IS NULL OR lower(m.full_name) LIKE '%' || v_clean_search || '%');
    END IF;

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

    IF COALESCE(p_member_classification, 'all') <> 'visitors_only' THEN
        SELECT COALESCE(
            jsonb_agg(
                jsonb_build_object(
                    'id', m.id,
                    'fullName', m.full_name,
                    'homeUnitId', m.home_unit_id,
                    'homeUnitName', su.unit_name,
                    'isActive', m.is_active,
                    'isMerged', m.is_merged,
                    'membershipClassification', m.membership_classification,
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
          AND m.is_merged = FALSE
          AND (v_effective_unit_ids IS NULL OR m.home_unit_id = ANY(v_effective_unit_ids))
          AND (v_clean_search IS NULL OR lower(m.full_name) LIKE '%' || v_clean_search || '%');
    END IF;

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
