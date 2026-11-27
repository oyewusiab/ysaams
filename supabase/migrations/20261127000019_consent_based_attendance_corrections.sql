-- ============================================================================
-- YSA Attendance Management System (YSA AMS)
-- Stake: Abeokuta Nigeria Obantoko Stake
-- Module: Consent-Based Attendance Corrections & Admin Override
-- Migration: 20261127000019_consent_based_attendance_corrections.sql
-- ============================================================================
-- Purpose:
--   1. Non-Destructive Correction Traceability:
--      - Extends attendance_records (correction_id, superseded_by_record_id).
--      - Extends session_visitors (is_voided, voided_at, voided_by, void_reason, correction_id).
--   2. Auditable Correction Ledger & Independent Contact Verification:
--      - Creates public.attendance_corrections with hashed single-use consent tokens,
--        confirmation codes, verified DB contact hashes, and out-of-band channel OTP hashes.
--      - Creates public.consent_verification_dispatches locked strictly to service_role.
--      - Enforces immutability on applied consent & administrator override evidence.
--   3. Accountless Participant Consent & Administrator Override RPCs:
--      - Initiated by authorized system_admin, stake_presidency, stake_clerk, or ysa_leader
--        (failing closed when ysa_leader has neither stake-wide auth nor assigned units).
--      - Blocks requested_by from submitting participant consent.
--      - Requires BOTH confirmation code AND verified DB contact + server-dispatched OTP.
--      - Preserves original rows, inserts corrected rows, and flags approved monthly reports
--        (has_pending_revision = TRUE) without mutating immutable approved snapshots.
-- ============================================================================

BEGIN;

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ----------------------------------------------------------------------------
-- PART 1: EXTEND CORE ATTENDANCE & VISITOR TABLES (NON-DESTRUCTIVE HISTORY)
-- ----------------------------------------------------------------------------

ALTER TABLE public.attendance_records
ADD COLUMN IF NOT EXISTS correction_id UUID DEFAULT NULL,
ADD COLUMN IF NOT EXISTS superseded_by_record_id UUID REFERENCES public.attendance_records(id) ON DELETE SET NULL;

ALTER TABLE public.session_visitors
ADD COLUMN IF NOT EXISTS is_voided BOOLEAN NOT NULL DEFAULT FALSE,
ADD COLUMN IF NOT EXISTS voided_at TIMESTAMPTZ DEFAULT NULL,
ADD COLUMN IF NOT EXISTS voided_by UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
ADD COLUMN IF NOT EXISTS void_reason TEXT DEFAULT NULL,
ADD COLUMN IF NOT EXISTS correction_id UUID DEFAULT NULL;

CREATE INDEX IF NOT EXISTS idx_attendance_records_correction_id
ON public.attendance_records(correction_id);

CREATE INDEX IF NOT EXISTS idx_session_visitors_is_voided
ON public.session_visitors(is_voided);

CREATE INDEX IF NOT EXISTS idx_session_visitors_correction_id
ON public.session_visitors(correction_id);

-- ----------------------------------------------------------------------------
-- PART 2: ATTENDANCE CORRECTIONS & OTP DISPATCH TABLES
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.attendance_corrections (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    target_record_type TEXT NOT NULL CHECK (target_record_type IN ('member_attendance', 'visitor_attendance')),
    attendance_record_id UUID REFERENCES public.attendance_records(id) ON DELETE RESTRICT,
    session_visitor_id UUID REFERENCES public.session_visitors(id) ON DELETE RESTRICT,
    session_id UUID NOT NULL REFERENCES public.activity_sessions(id) ON DELETE RESTRICT,
    correction_type TEXT NOT NULL CHECK (
        correction_type IN (
            'name_identity',
            'unit_reassignment',
            'membership_classification',
            'participant_reassignment'
        )
    ),
    old_values JSONB NOT NULL DEFAULT '{}'::jsonb,
    new_values JSONB NOT NULL DEFAULT '{}'::jsonb,
    target_member_id UUID REFERENCES public.members(id) ON DELETE RESTRICT,
    target_unit_id UUID REFERENCES public.stake_units(id) ON DELETE RESTRICT,
    target_classification TEXT CHECK (target_classification IN ('member', 'non_member')),
    target_attendee_name TEXT DEFAULT NULL,
    reason TEXT NOT NULL CHECK (char_length(btrim(reason)) >= 5),
    status TEXT NOT NULL DEFAULT 'pending_consent' CHECK (
        status IN (
            'pending_consent',
            'applied',
            'rejected',
            'expired',
            'cancelled',
            'applied_admin_override'
        )
    ),
    is_admin_override BOOLEAN NOT NULL DEFAULT FALSE,
    requested_by UUID NOT NULL REFERENCES public.user_profiles(id) ON DELETE RESTRICT,
    requested_by_role TEXT DEFAULT NULL,
    consent_token_hash TEXT UNIQUE,
    confirmation_code_hash TEXT,
    consent_expires_at TIMESTAMPTZ,
    verification_channel TEXT NOT NULL DEFAULT 'unverified' CHECK (
        verification_channel IN ('email', 'phone', 'unverified')
    ),
    verified_contact_hash TEXT DEFAULT NULL,
    verified_contact_masked TEXT DEFAULT NULL,
    channel_otp_hash TEXT DEFAULT NULL,
    channel_otp_expires_at TIMESTAMPTZ DEFAULT NULL,
    channel_otp_dispatched_at TIMESTAMPTZ DEFAULT NULL,
    channel_otp_attempts INT NOT NULL DEFAULT 0,
    max_consent_attempts INT NOT NULL DEFAULT 5,
    consent_attempts INT NOT NULL DEFAULT 0,
    participant_response TEXT CHECK (participant_response IN ('approved', 'rejected')),
    participant_response_note TEXT DEFAULT NULL,
    consented_at TIMESTAMPTZ DEFAULT NULL,
    consent_evidence JSONB DEFAULT NULL,
    applied_at TIMESTAMPTZ DEFAULT NULL,
    applied_by UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    CONSTRAINT chk_correction_target_ref CHECK (
        (target_record_type = 'member_attendance' AND attendance_record_id IS NOT NULL)
        OR (target_record_type = 'visitor_attendance' AND session_visitor_id IS NOT NULL)
    )
);

CREATE INDEX IF NOT EXISTS idx_attendance_corrections_session ON public.attendance_corrections(session_id);
CREATE INDEX IF NOT EXISTS idx_attendance_corrections_status ON public.attendance_corrections(status);
CREATE INDEX IF NOT EXISTS idx_attendance_corrections_requested_by ON public.attendance_corrections(requested_by);
CREATE INDEX IF NOT EXISTS idx_attendance_corrections_target_unit ON public.attendance_corrections(target_unit_id);
CREATE INDEX IF NOT EXISTS idx_attendance_corrections_target_member ON public.attendance_corrections(target_member_id);
CREATE INDEX IF NOT EXISTS idx_attendance_corrections_expires ON public.attendance_corrections(consent_expires_at);

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'fk_attendance_records_correction'
    ) THEN
        ALTER TABLE public.attendance_records
        ADD CONSTRAINT fk_attendance_records_correction
        FOREIGN KEY (correction_id) REFERENCES public.attendance_corrections(id) ON DELETE SET NULL;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'fk_session_visitors_correction'
    ) THEN
        ALTER TABLE public.session_visitors
        ADD CONSTRAINT fk_session_visitors_correction
        FOREIGN KEY (correction_id) REFERENCES public.attendance_corrections(id) ON DELETE SET NULL;
    END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.consent_verification_dispatches (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    correction_id UUID NOT NULL REFERENCES public.attendance_corrections(id) ON DELETE CASCADE,
    channel TEXT NOT NULL CHECK (channel IN ('email', 'phone')),
    recipient_masked TEXT NOT NULL,
    provider TEXT NOT NULL,
    provider_message_id TEXT DEFAULT NULL,
    delivery_status TEXT NOT NULL CHECK (
        delivery_status IN ('sent', 'failed', 'provider_not_configured')
    ),
    dispatched_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    error_detail TEXT DEFAULT NULL
);

CREATE INDEX IF NOT EXISTS idx_consent_dispatches_correction
ON public.consent_verification_dispatches(correction_id, dispatched_at DESC);

ALTER TABLE public.consent_verification_dispatches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.consent_verification_dispatches FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.consent_verification_dispatches FROM PUBLIC, anon, authenticated;

-- Protect applied consent and administrator override evidence from mutation or deletion
CREATE OR REPLACE FUNCTION public.fn_protect_applied_attendance_corrections()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        IF OLD.status IN ('applied', 'applied_admin_override') THEN
            RAISE EXCEPTION 'Applied attendance corrections and consent/override evidence cannot be deleted.';
        END IF;
        RETURN OLD;
    END IF;

    IF TG_OP = 'UPDATE' AND OLD.status IN ('applied', 'applied_admin_override') THEN
        RAISE EXCEPTION 'Applied attendance corrections and consent/override evidence are immutable.';
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_applied_attendance_corrections ON public.attendance_corrections;
CREATE TRIGGER trg_protect_applied_attendance_corrections
BEFORE UPDATE OR DELETE ON public.attendance_corrections
FOR EACH ROW
EXECUTE FUNCTION public.fn_protect_applied_attendance_corrections();

-- ----------------------------------------------------------------------------
-- PART 3: AUTHORIZATION, HASHING & NORMALIZATION HELPERS
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.can_initiate_attendance_correction(p_user_id UUID)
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

REVOKE EXECUTE ON FUNCTION public.can_initiate_attendance_correction(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.can_initiate_attendance_correction(UUID) TO authenticated, anon;

CREATE OR REPLACE FUNCTION public.fn_sha256_hex(p_value TEXT)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
SET search_path = public, extensions, pg_temp
AS $$
    SELECT encode(digest(COALESCE(p_value, ''), 'sha256'), 'hex');
$$;

REVOKE EXECUTE ON FUNCTION public.fn_sha256_hex(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_sha256_hex(TEXT) TO authenticated, anon, service_role;

CREATE OR REPLACE FUNCTION public.fn_normalize_contact_for_hash(
    p_channel TEXT,
    p_value TEXT
)
RETURNS TEXT
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
    v_clean TEXT;
BEGIN
    IF p_value IS NULL THEN
        RETURN '';
    END IF;

    IF p_channel = 'email' THEN
        RETURN lower(btrim(p_value));
    END IF;

    IF p_channel = 'phone' THEN
        v_clean := regexp_replace(btrim(p_value), '[^0-9]', '', 'g');
        IF v_clean LIKE '2340%' AND char_length(v_clean) = 14 THEN
            v_clean := '234' || substr(v_clean, 5);
        ELSIF v_clean LIKE '0%' AND char_length(v_clean) = 11 THEN
            v_clean := '234' || substr(v_clean, 2);
        END IF;
        RETURN v_clean;
    END IF;

    RETURN lower(btrim(p_value));
END;
$$;

REVOKE EXECUTE ON FUNCTION public.fn_normalize_contact_for_hash(TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_normalize_contact_for_hash(TEXT, TEXT) TO authenticated, anon, service_role;

CREATE OR REPLACE FUNCTION public.fn_mask_verified_contact(
    p_channel TEXT,
    p_value TEXT
)
RETURNS TEXT
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
    v_clean TEXT;
    v_at INT;
    v_local TEXT;
    v_domain TEXT;
BEGIN
    IF p_value IS NULL OR btrim(p_value) = '' THEN
        RETURN NULL;
    END IF;

    v_clean := btrim(p_value);

    IF p_channel = 'email' THEN
        v_at := strpos(v_clean, '@');
        IF v_at > 1 THEN
            v_local := substr(v_clean, 1, v_at - 1);
            v_domain := substr(v_clean, v_at);
            RETURN substr(v_local, 1, 1) || '***' || v_domain;
        END IF;
        RETURN '***';
    END IF;

    IF p_channel = 'phone' THEN
        v_clean := regexp_replace(v_clean, '[^0-9]', '', 'g');
        IF char_length(v_clean) >= 4 THEN
            RETURN '****' || right(v_clean, 4);
        END IF;
        RETURN '****';
    END IF;

    RETURN '***';
END;
$$;

REVOKE EXECUTE ON FUNCTION public.fn_mask_verified_contact(TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_mask_verified_contact(TEXT, TEXT) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- PART 4: RLS POLICIES FOR ATTENDANCE CORRECTIONS
-- ----------------------------------------------------------------------------

ALTER TABLE public.attendance_corrections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.attendance_corrections FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS policy_attendance_corrections_select ON public.attendance_corrections;
CREATE POLICY policy_attendance_corrections_select ON public.attendance_corrections
FOR SELECT TO authenticated
USING (
    public.is_stake_wide_leader(auth.uid())
    OR public.is_stake_clerk(auth.uid())
    OR public.is_explicit_stake_ysa_leader(auth.uid())
    OR (
        public.can_initiate_attendance_correction(auth.uid())
        AND (
            requested_by = auth.uid()
            OR target_unit_id IN (SELECT unit_id FROM public.get_user_assigned_units(auth.uid()))
            OR (
                NULLIF(old_values->>'unitId', '') IS NOT NULL
                AND (old_values->>'unitId')::uuid IN (SELECT unit_id FROM public.get_user_assigned_units(auth.uid()))
            )
        )
    )
    OR (
        status IN ('applied', 'applied_admin_override')
        AND (
            target_unit_id IN (SELECT unit_id FROM public.get_user_assigned_units(auth.uid()))
            OR (
                NULLIF(old_values->>'unitId', '') IS NOT NULL
                AND (old_values->>'unitId')::uuid IN (SELECT unit_id FROM public.get_user_assigned_units(auth.uid()))
            )
        )
    )
);

-- All mutations must go through SECURITY DEFINER RPCs
DROP POLICY IF EXISTS policy_attendance_corrections_insert ON public.attendance_corrections;
CREATE POLICY policy_attendance_corrections_insert ON public.attendance_corrections
FOR INSERT TO authenticated
WITH CHECK (FALSE);

DROP POLICY IF EXISTS policy_attendance_corrections_update ON public.attendance_corrections;
CREATE POLICY policy_attendance_corrections_update ON public.attendance_corrections
FOR UPDATE TO authenticated
USING (FALSE)
WITH CHECK (FALSE);

DROP POLICY IF EXISTS policy_attendance_corrections_delete ON public.attendance_corrections;
CREATE POLICY policy_attendance_corrections_delete ON public.attendance_corrections
FOR DELETE TO authenticated
USING (FALSE);

-- ----------------------------------------------------------------------------
-- PART 5: INTERNAL NON-DESTRUCTIVE CORRECTION APPLICATOR
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.fn_apply_validated_attendance_correction(
    p_correction_id UUID,
    p_actor_id UUID,
    p_is_override BOOLEAN DEFAULT FALSE
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
    v_corr RECORD;
    v_session public.activity_sessions%ROWTYPE;
    v_att RECORD;
    v_vis RECORD;
    v_target_member public.members%ROWTYPE;
    v_target_unit public.stake_units%ROWTYPE;
    v_eff_classification TEXT;
    v_eff_unit_id UUID;
    v_eff_member_id UUID;
    v_eff_name TEXT;
    v_old_member_id UUID := NULL;
    v_old_unit_id UUID;
    v_old_class TEXT;
    v_old_checkin TIMESTAMPTZ;
    v_old_phone TEXT;
    v_new_record_id UUID := NULL;
    v_new_visitor_id UUID := NULL;
    v_affected_units UUID[] := '{}';
    v_session_year INT;
    v_session_month INT;
BEGIN
    SELECT * INTO v_corr
    FROM public.attendance_corrections
    WHERE id = p_correction_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Attendance correction request (%) not found.', p_correction_id;
    END IF;

    SELECT * INTO v_session
    FROM public.activity_sessions
    WHERE id = v_corr.session_id;

    IF v_session.id IS NULL OR v_session.status = 'cancelled' OR v_session.cancelled_at IS NOT NULL THEN
        RAISE EXCEPTION 'Target session is invalid or cancelled and cannot accept corrections.';
    END IF;

    IF v_corr.target_unit_id IS NOT NULL THEN
        SELECT * INTO v_target_unit
        FROM public.stake_units
        WHERE id = v_corr.target_unit_id AND is_active = TRUE;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Target Ward or Branch is invalid or inactive.';
        END IF;
    END IF;

    v_eff_classification := COALESCE(
        v_corr.target_classification,
        CASE WHEN v_corr.target_record_type = 'member_attendance' THEN 'member' ELSE 'non_member' END
    );

    -- Lock and validate the original attendance row
    IF v_corr.target_record_type = 'member_attendance' THEN
        SELECT ar.*, m.full_name AS current_member_name, m.phone_number AS current_member_phone
        INTO v_att
        FROM public.attendance_records ar
        JOIN public.members m ON m.id = ar.member_id
        WHERE ar.id = v_corr.attendance_record_id
        FOR UPDATE OF ar;

        IF NOT FOUND OR v_att.is_voided THEN
            RAISE EXCEPTION 'Original member attendance record is missing or has already been voided.';
        END IF;

        v_old_member_id := v_att.member_id;
        v_old_unit_id := v_att.recorded_unit_id;
        v_old_class := v_att.selected_class;
        v_old_checkin := v_att.check_in_time;
        v_old_phone := v_att.current_member_phone;
        v_eff_unit_id := COALESCE(v_corr.target_unit_id, v_att.recorded_unit_id);
        v_eff_member_id := COALESCE(v_corr.target_member_id, v_att.member_id);
        v_eff_name := COALESCE(NULLIF(btrim(v_corr.target_attendee_name), ''), v_att.current_member_name);

        -- Void original member attendance row non-destructively
        UPDATE public.attendance_records
        SET is_voided = TRUE,
            voided_at = timezone('utc'::text, now()),
            voided_by = p_actor_id,
            void_reason = 'Attendance correction (' || v_corr.correction_type || '): ' || v_corr.reason,
            correction_id = v_corr.id
        WHERE id = v_att.id;
    ELSE
        SELECT sv.* INTO v_vis
        FROM public.session_visitors sv
        WHERE sv.id = v_corr.session_visitor_id
        FOR UPDATE;

        IF NOT FOUND OR v_vis.is_voided THEN
            RAISE EXCEPTION 'Original visitor attendance record is missing or has already been voided.';
        END IF;

        v_old_unit_id := v_vis.inviting_unit_id;
        v_old_class := v_vis.selected_class;
        v_old_checkin := v_vis.created_at;
        v_old_phone := v_vis.contact_phone;
        v_eff_unit_id := COALESCE(v_corr.target_unit_id, v_vis.inviting_unit_id);
        v_eff_member_id := v_corr.target_member_id;
        v_eff_name := COALESCE(NULLIF(btrim(v_corr.target_attendee_name), ''), v_vis.full_name);

        -- Void original visitor row non-destructively
        UPDATE public.session_visitors
        SET is_voided = TRUE,
            voided_at = timezone('utc'::text, now()),
            voided_by = p_actor_id,
            void_reason = 'Attendance correction (' || v_corr.correction_type || '): ' || v_corr.reason,
            correction_id = v_corr.id
        WHERE id = v_vis.id;
    END IF;

    -- Insert corrected replacement row (never merges distinct identities, prevents active duplicates)
    IF v_eff_classification = 'member' THEN
        IF v_eff_member_id IS NULL THEN
            RAISE EXCEPTION 'Target member ID is required when classifying attendance as a Church Member.';
        END IF;

        SELECT * INTO v_target_member
        FROM public.members
        WHERE id = v_eff_member_id AND is_active = TRUE;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Target Church Member (%) does not exist or is inactive.', v_eff_member_id;
        END IF;

        IF EXISTS (
            SELECT 1
            FROM public.attendance_records
            WHERE session_id = v_corr.session_id
              AND member_id = v_eff_member_id
              AND is_voided = FALSE
        ) THEN
            RAISE EXCEPTION 'Cannot apply correction: Target member "%" already has an active attendance record in this session.',
                v_target_member.full_name;
        END IF;

        -- Name correction on same member identity (prior full name preserved inside old_values & audit_logs)
        IF v_corr.correction_type = 'name_identity'
           AND NULLIF(btrim(v_corr.target_attendee_name), '') IS NOT NULL
           AND (v_corr.target_member_id IS NULL OR (v_corr.target_record_type = 'member_attendance' AND v_corr.target_member_id = v_old_member_id))
        THEN
            UPDATE public.members
            SET full_name = btrim(v_corr.target_attendee_name),
                updated_at = timezone('utc'::text, now())
            WHERE id = v_eff_member_id;
        END IF;

        v_eff_unit_id := COALESCE(v_eff_unit_id, v_target_member.home_unit_id);

        INSERT INTO public.attendance_records (
            session_id,
            member_id,
            recorded_unit_id,
            selected_class,
            check_in_time,
            is_manual_adjustment,
            correction_id
        )
        VALUES (
            v_corr.session_id,
            v_eff_member_id,
            v_eff_unit_id,
            v_old_class,
            COALESCE(v_old_checkin, timezone('utc'::text, now())),
            TRUE,
            v_corr.id
        )
        RETURNING id INTO v_new_record_id;

        IF v_corr.target_record_type = 'member_attendance' THEN
            UPDATE public.attendance_records
            SET superseded_by_record_id = v_new_record_id
            WHERE id = v_corr.attendance_record_id;
        END IF;
    ELSE
        -- Non-member / visitor replacement row
        INSERT INTO public.session_visitors (
            session_id,
            full_name,
            contact_phone,
            is_church_member,
            inviting_unit_id,
            selected_class,
            correction_id,
            created_at
        )
        VALUES (
            v_corr.session_id,
            v_eff_name,
            v_old_phone,
            FALSE,
            v_eff_unit_id,
            v_old_class,
            v_corr.id,
            COALESCE(v_old_checkin, timezone('utc'::text, now()))
        )
        RETURNING id INTO v_new_visitor_id;
    END IF;

    -- Mark affected approved monthly reports for revision without altering immutable snapshots
    IF v_old_unit_id IS NOT NULL THEN
        v_affected_units := array_append(v_affected_units, v_old_unit_id);
    END IF;
    IF v_eff_unit_id IS NOT NULL AND NOT (v_eff_unit_id = ANY(v_affected_units)) THEN
        v_affected_units := array_append(v_affected_units, v_eff_unit_id);
    END IF;

    v_session_year := EXTRACT(YEAR FROM v_session.session_date)::INT;
    v_session_month := EXTRACT(MONTH FROM v_session.session_date)::INT;

    UPDATE public.gathering_place_monthly_reports
    SET has_pending_revision = TRUE,
        revision_trigger_reason = CASE
            WHEN p_is_override THEN 'Administrator attendance correction override applied on ' || (timezone('Africa/Lagos', now()))::date
            ELSE 'Participant-consented attendance correction applied on ' || (timezone('Africa/Lagos', now()))::date
        END,
        updated_at = timezone('utc'::text, now())
    WHERE reporting_year = v_session_year
      AND reporting_month = v_session_month
      AND status = 'approved'
      AND (array_length(v_affected_units, 1) IS NULL OR unit_ids && v_affected_units);

    -- Write immutable audit log
    INSERT INTO public.audit_logs (
        actor_id,
        action,
        target_record_id,
        target_table,
        outcome,
        metadata
    )
    VALUES (
        p_actor_id,
        CASE WHEN p_is_override THEN 'ATTENDANCE_CORRECTION_ADMIN_OVERRIDE' ELSE 'ATTENDANCE_CORRECTION_CONSENT_APPLIED' END,
        v_corr.id::text,
        'attendance_corrections',
        'success',
        jsonb_build_object(
            'correction_id', v_corr.id,
            'correction_type', v_corr.correction_type,
            'target_record_type', v_corr.target_record_type,
            'session_id', v_corr.session_id,
            'old_values', v_corr.old_values,
            'new_values', v_corr.new_values,
            'reason', v_corr.reason,
            'requested_by', v_corr.requested_by,
            'is_admin_override', p_is_override,
            'new_attendance_record_id', v_new_record_id,
            'new_session_visitor_id', v_new_visitor_id
        )
    );

    RETURN jsonb_build_object(
        'success', TRUE,
        'newAttendanceRecordId', v_new_record_id,
        'newSessionVisitorId', v_new_visitor_id
    );
END;
$$;

REVOKE ALL ON FUNCTION public.fn_apply_validated_attendance_correction(UUID, UUID, BOOLEAN) FROM PUBLIC, anon, authenticated;

-- ----------------------------------------------------------------------------
-- PART 6: PUBLIC & AUTHENTICATED CONSENT WORKFLOW RPCS
-- ----------------------------------------------------------------------------

-- 6A. Create a consent-based attendance correction request
CREATE OR REPLACE FUNCTION public.rpc_create_attendance_correction_request(
    p_target_record_type TEXT,
    p_attendance_record_id UUID DEFAULT NULL,
    p_session_visitor_id UUID DEFAULT NULL,
    p_correction_type TEXT DEFAULT 'unit_reassignment',
    p_target_member_id UUID DEFAULT NULL,
    p_target_unit_id UUID DEFAULT NULL,
    p_target_classification TEXT DEFAULT NULL,
    p_target_attendee_name TEXT DEFAULT NULL,
    p_reason TEXT DEFAULT NULL,
    p_expires_in_hours INT DEFAULT 48
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
    v_caller_id UUID := auth.uid();
    v_caller_role TEXT;
    v_is_stake_wide BOOLEAN;
    v_att RECORD;
    v_vis RECORD;
    v_session public.activity_sessions%ROWTYPE;
    v_target_member public.members%ROWTYPE;
    v_target_unit public.stake_units%ROWTYPE;
    v_old_unit_id UUID;
    v_old_unit_name TEXT;
    v_old_name TEXT;
    v_old_classification TEXT;
    v_old_member_id UUID := NULL;
    v_old_values JSONB;
    v_new_values JSONB;
    v_new_unit_name TEXT := NULL;
    v_verified_channel TEXT := 'unverified';
    v_verified_contact_raw TEXT := NULL;
    v_verified_contact_hash TEXT := NULL;
    v_verified_contact_masked TEXT := NULL;
    v_consent_token TEXT;
    v_confirmation_code TEXT;
    v_expires_at TIMESTAMPTZ;
    v_correction_id UUID;
    v_lagos_today DATE := (timezone('Africa/Lagos', now()))::date;
BEGIN
    IF v_caller_id IS NULL THEN
        RAISE EXCEPTION 'Authentication required.';
    END IF;

    IF NOT public.can_initiate_attendance_correction(v_caller_id) THEN
        RAISE EXCEPTION 'Permission denied. Only authorized System Administrator, Stake Presidency, Stake Clerk, or YSA Leaders may initiate attendance corrections.';
    END IF;

    IF p_reason IS NULL OR char_length(btrim(p_reason)) < 5 THEN
        RAISE EXCEPTION 'A detailed reason (minimum 5 characters) is required for attendance corrections.';
    END IF;

    IF p_correction_type NOT IN ('name_identity', 'unit_reassignment', 'membership_classification', 'participant_reassignment') THEN
        RAISE EXCEPTION 'Invalid correction type: %.', p_correction_type;
    END IF;

    IF p_target_record_type NOT IN ('member_attendance', 'visitor_attendance') THEN
        RAISE EXCEPTION 'Invalid target record type: %.', p_target_record_type;
    END IF;

    SELECT role_name INTO v_caller_role
    FROM public.user_roles
    WHERE user_id = v_caller_id
      AND role_name IN ('system_admin', 'stake_presidency', 'stake_clerk', 'ysa_leader')
    ORDER BY CASE role_name
        WHEN 'system_admin' THEN 1
        WHEN 'stake_presidency' THEN 2
        WHEN 'stake_clerk' THEN 3
        ELSE 4
    END
    LIMIT 1;

    v_is_stake_wide := public.is_stake_wide_leader(v_caller_id)
        OR public.is_stake_clerk(v_caller_id)
        OR public.is_explicit_stake_ysa_leader(v_caller_id);

    -- Inspect original attendance record & look up verified DB contact channel
    IF p_target_record_type = 'member_attendance' THEN
        SELECT ar.*, m.full_name, m.email, m.phone_number, su.unit_name
        INTO v_att
        FROM public.attendance_records ar
        JOIN public.members m ON m.id = ar.member_id
        LEFT JOIN public.stake_units su ON su.id = ar.recorded_unit_id
        WHERE ar.id = p_attendance_record_id;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Target attendance record not found.';
        END IF;
        IF v_att.is_voided THEN
            RAISE EXCEPTION 'Original attendance record has already been voided and cannot be corrected again.';
        END IF;

        IF EXISTS (
            SELECT 1 FROM public.attendance_corrections
            WHERE attendance_record_id = p_attendance_record_id
              AND status = 'pending_consent'
        ) THEN
            RAISE EXCEPTION 'A pending consent correction request already exists for this attendance record.';
        END IF;

        SELECT * INTO v_session FROM public.activity_sessions WHERE id = v_att.session_id;
        v_old_member_id := v_att.member_id;
        v_old_unit_id := v_att.recorded_unit_id;
        v_old_unit_name := v_att.unit_name;
        v_old_name := v_att.full_name;
        v_old_classification := 'member';

        IF v_att.email IS NOT NULL AND position('@' IN v_att.email) > 1 THEN
            v_verified_channel := 'email';
            v_verified_contact_raw := v_att.email;
        ELSIF v_att.phone_number IS NOT NULL AND char_length(regexp_replace(v_att.phone_number, '[^0-9]', '', 'g')) >= 7 THEN
            v_verified_channel := 'phone';
            v_verified_contact_raw := v_att.phone_number;
        END IF;
    ELSE
        SELECT sv.*, su.unit_name
        INTO v_vis
        FROM public.session_visitors sv
        LEFT JOIN public.stake_units su ON su.id = sv.inviting_unit_id
        WHERE sv.id = p_session_visitor_id;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Target visitor attendance record not found.';
        END IF;
        IF v_vis.is_voided THEN
            RAISE EXCEPTION 'Original visitor attendance record has already been voided and cannot be corrected again.';
        END IF;

        IF EXISTS (
            SELECT 1 FROM public.attendance_corrections
            WHERE session_visitor_id = p_session_visitor_id
              AND status = 'pending_consent'
        ) THEN
            RAISE EXCEPTION 'A pending consent correction request already exists for this visitor record.';
        END IF;

        SELECT * INTO v_session FROM public.activity_sessions WHERE id = v_vis.session_id;
        v_old_unit_id := v_vis.inviting_unit_id;
        v_old_unit_name := COALESCE(v_vis.unit_name, 'Unassigned Visitor');
        v_old_name := v_vis.full_name;
        v_old_classification := CASE WHEN v_vis.is_church_member THEN 'member' ELSE 'non_member' END;

        IF v_vis.contact_phone IS NOT NULL AND char_length(regexp_replace(v_vis.contact_phone, '[^0-9]', '', 'g')) >= 7 THEN
            v_verified_channel := 'phone';
            v_verified_contact_raw := v_vis.contact_phone;
        END IF;
    END IF;

    IF v_session.id IS NULL OR v_session.status = 'cancelled' OR v_session.cancelled_at IS NOT NULL OR v_session.session_date > v_lagos_today THEN
        RAISE EXCEPTION 'Target session is invalid, cancelled, or in the future.';
    END IF;

    -- Fail-closed unit scope verification for unit-restricted YSA Leaders
    IF NOT v_is_stake_wide THEN
        IF v_old_unit_id IS NULL OR NOT EXISTS (
            SELECT 1 FROM public.get_user_assigned_units(v_caller_id) uau WHERE uau.unit_id = v_old_unit_id
        ) THEN
            IF p_target_unit_id IS NULL OR NOT EXISTS (
                SELECT 1 FROM public.get_user_assigned_units(v_caller_id) uau WHERE uau.unit_id = p_target_unit_id
            ) THEN
                RAISE EXCEPTION 'Permission denied: Neither the original nor target unit falls within your authorized YSA Leader units.';
            END IF;
        END IF;
    END IF;

    IF p_target_unit_id IS NOT NULL THEN
        SELECT * INTO v_target_unit FROM public.stake_units WHERE id = p_target_unit_id AND is_active = TRUE;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'Selected target Ward or Branch is invalid or inactive.';
        END IF;
        v_new_unit_name := v_target_unit.unit_name;
    END IF;

    IF p_target_member_id IS NOT NULL THEN
        SELECT * INTO v_target_member FROM public.members WHERE id = p_target_member_id AND is_active = TRUE;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'Selected target member record does not exist or is inactive.';
        END IF;
    END IF;

    -- Also check if reassigning to a verified target member provides a contact channel when original lacked one
    IF v_verified_channel = 'unverified' AND v_target_member.id IS NOT NULL THEN
        IF v_target_member.email IS NOT NULL AND position('@' IN v_target_member.email) > 1 THEN
            v_verified_channel := 'email';
            v_verified_contact_raw := v_target_member.email;
        ELSIF v_target_member.phone_number IS NOT NULL AND char_length(regexp_replace(v_target_member.phone_number, '[^0-9]', '', 'g')) >= 7 THEN
            v_verified_channel := 'phone';
            v_verified_contact_raw := v_target_member.phone_number;
        END IF;
    END IF;

    IF v_verified_channel IN ('email', 'phone') AND v_verified_contact_raw IS NOT NULL THEN
        v_verified_contact_hash := public.fn_sha256_hex(
            public.fn_normalize_contact_for_hash(v_verified_channel, v_verified_contact_raw)
        );
        v_verified_contact_masked := public.fn_mask_verified_contact(v_verified_channel, v_verified_contact_raw);
    END IF;

    v_old_values := jsonb_build_object(
        'attendeeName', v_old_name,
        'memberId', v_old_member_id,
        'unitId', v_old_unit_id,
        'unitName', v_old_unit_name,
        'classification', v_old_classification
    );

    v_new_values := jsonb_build_object(
        'attendeeName', COALESCE(NULLIF(btrim(p_target_attendee_name), ''), v_target_member.full_name, v_old_name),
        'memberId', COALESCE(p_target_member_id, CASE WHEN COALESCE(p_target_classification, v_old_classification) = 'non_member' THEN NULL ELSE v_old_member_id END),
        'unitId', COALESCE(p_target_unit_id, v_target_member.home_unit_id, v_old_unit_id),
        'unitName', COALESCE(v_new_unit_name, v_old_unit_name),
        'classification', COALESCE(p_target_classification, v_old_classification)
    );

    v_consent_token := encode(gen_random_bytes(16), 'hex');
    v_confirmation_code := upper(substr(encode(gen_random_bytes(4), 'hex'), 1, 8));
    v_expires_at := timezone('utc'::text, now()) + make_interval(hours => GREATEST(1, LEAST(COALESCE(p_expires_in_hours, 48), 168)));

    INSERT INTO public.attendance_corrections (
        target_record_type,
        attendance_record_id,
        session_visitor_id,
        session_id,
        correction_type,
        old_values,
        new_values,
        target_member_id,
        target_unit_id,
        target_classification,
        target_attendee_name,
        reason,
        status,
        is_admin_override,
        requested_by,
        requested_by_role,
        consent_token_hash,
        confirmation_code_hash,
        consent_expires_at,
        verification_channel,
        verified_contact_hash,
        verified_contact_masked
    )
    VALUES (
        p_target_record_type,
        CASE WHEN p_target_record_type = 'member_attendance' THEN p_attendance_record_id ELSE NULL END,
        CASE WHEN p_target_record_type = 'visitor_attendance' THEN p_session_visitor_id ELSE NULL END,
        v_session.id,
        p_correction_type,
        v_old_values,
        v_new_values,
        p_target_member_id,
        p_target_unit_id,
        p_target_classification,
        NULLIF(btrim(p_target_attendee_name), ''),
        btrim(p_reason),
        'pending_consent',
        FALSE,
        v_caller_id,
        v_caller_role,
        public.fn_sha256_hex(v_consent_token),
        public.fn_sha256_hex(v_confirmation_code),
        v_expires_at,
        v_verified_channel,
        v_verified_contact_hash,
        v_verified_contact_masked
    )
    RETURNING id INTO v_correction_id;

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
        'ATTENDANCE_CORRECTION_REQUESTED',
        v_correction_id::text,
        'attendance_corrections',
        'success',
        jsonb_build_object(
            'correction_id', v_correction_id,
            'correction_type', p_correction_type,
            'target_record_type', p_target_record_type,
            'verification_channel', v_verified_channel,
            'old_values', v_old_values,
            'new_values', v_new_values,
            'reason', btrim(p_reason)
        )
    );

    RETURN jsonb_build_object(
        'correctionId', v_correction_id,
        'consentToken', v_consent_token,
        'confirmationCode', v_confirmation_code,
        'expiresAt', v_expires_at,
        'verificationChannel', v_verified_channel,
        'maskedContact', v_verified_contact_masked,
        'canDispatchChannelOtp', (v_verified_channel IN ('email', 'phone')),
        'status', 'pending_consent'
    );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.rpc_create_attendance_correction_request(
    TEXT, UUID, UUID, TEXT, UUID, UUID, TEXT, TEXT, TEXT, INT
) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_create_attendance_correction_request(
    TEXT, UUID, UUID, TEXT, UUID, UUID, TEXT, TEXT, TEXT, INT
) TO authenticated;

-- 6B. Record server-side OTP dispatch hash (strictly service_role only)
CREATE OR REPLACE FUNCTION public.rpc_record_channel_otp_dispatch(
    p_correction_id UUID,
    p_otp_hash TEXT,
    p_expires_at TIMESTAMPTZ,
    p_channel TEXT,
    p_provider TEXT,
    p_provider_message_id TEXT,
    p_delivery_status TEXT,
    p_error_detail TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_corr RECORD;
BEGIN
    SELECT * INTO v_corr
    FROM public.attendance_corrections
    WHERE id = p_correction_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Attendance correction request (%) not found.', p_correction_id;
    END IF;

    IF v_corr.status <> 'pending_consent' THEN
        RAISE EXCEPTION 'Channel OTP can only be dispatched for pending_consent requests.';
    END IF;

    INSERT INTO public.consent_verification_dispatches (
        correction_id,
        channel,
        recipient_masked,
        provider,
        provider_message_id,
        delivery_status,
        error_detail
    )
    VALUES (
        p_correction_id,
        p_channel,
        COALESCE(v_corr.verified_contact_masked, '***'),
        p_provider,
        p_provider_message_id,
        p_delivery_status,
        p_error_detail
    );

    IF p_delivery_status = 'sent' THEN
        UPDATE public.attendance_corrections
        SET channel_otp_hash = p_otp_hash,
            channel_otp_expires_at = p_expires_at,
            channel_otp_dispatched_at = timezone('utc'::text, now()),
            channel_otp_attempts = 0,
            updated_at = timezone('utc'::text, now())
        WHERE id = p_correction_id;
    END IF;

    RETURN jsonb_build_object(
        'recorded', TRUE,
        'deliveryStatus', p_delivery_status,
        'dispatchedAt', timezone('utc'::text, now())
    );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_record_channel_otp_dispatch(UUID, TEXT, TIMESTAMPTZ, TEXT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_record_channel_otp_dispatch(UUID, TEXT, TIMESTAMPTZ, TEXT, TEXT, TEXT, TEXT, TEXT) TO service_role;

-- 6C. Public token lookup (returns masked contact & comparison details only)
CREATE OR REPLACE FUNCTION public.rpc_lookup_attendance_correction_consent(
    p_token TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
    v_corr RECORD;
    v_session RECORD;
    v_requester RECORD;
    v_is_expired BOOLEAN;
BEGIN
    IF p_token IS NULL OR btrim(p_token) = '' THEN
        RETURN jsonb_build_object('found', FALSE);
    END IF;

    SELECT * INTO v_corr
    FROM public.attendance_corrections
    WHERE consent_token_hash = public.fn_sha256_hex(btrim(p_token));

    IF NOT FOUND THEN
        RETURN jsonb_build_object('found', FALSE);
    END IF;

    SELECT session_title, session_date INTO v_session
    FROM public.activity_sessions
    WHERE id = v_corr.session_id;

    SELECT full_name INTO v_requester
    FROM public.user_profiles
    WHERE id = v_corr.requested_by;

    v_is_expired := COALESCE(v_corr.consent_expires_at < timezone('utc'::text, now()), FALSE);

    RETURN jsonb_build_object(
        'found', TRUE,
        'correctionId', v_corr.id,
        'status', CASE WHEN v_corr.status = 'pending_consent' AND v_is_expired THEN 'expired' ELSE v_corr.status END,
        'correctionType', v_corr.correction_type,
        'targetRecordType', v_corr.target_record_type,
        'oldValues', v_corr.old_values,
        'newValues', v_corr.new_values,
        'reason', v_corr.reason,
        'expiresAt', v_corr.consent_expires_at,
        'isExpired', v_is_expired,
        'verificationChannel', v_corr.verification_channel,
        'maskedContact', v_corr.verified_contact_masked,
        'channelOtpDispatched', (v_corr.channel_otp_hash IS NOT NULL),
        'channelOtpDispatchedAt', v_corr.channel_otp_dispatched_at,
        'channelOtpExpiresAt', v_corr.channel_otp_expires_at,
        'requesterName', COALESCE(v_requester.full_name, 'Stake Leadership'),
        'sessionTitle', COALESCE(v_session.session_title, 'Activity Session'),
        'sessionDate', v_session.session_date,
        'consentAttempts', v_corr.consent_attempts,
        'maxConsentAttempts', v_corr.max_consent_attempts
    );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.rpc_lookup_attendance_correction_consent(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_lookup_attendance_correction_consent(TEXT) TO anon, authenticated;

-- 6D. Accountless participant consent submission with independent DB contact & channel OTP verification
CREATE OR REPLACE FUNCTION public.rpc_respond_attendance_correction_consent(
    p_token TEXT,
    p_confirmation_code TEXT,
    p_channel_otp TEXT,
    p_contact_input TEXT,
    p_decision TEXT,
    p_note TEXT DEFAULT NULL,
    p_client_metadata JSONB DEFAULT '{}'::jsonb
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
    v_corr RECORD;
    v_auth_uid UUID := auth.uid();
    v_normalized_contact TEXT;
    v_evidence JSONB;
    v_apply_result JSONB;
BEGIN
    IF p_decision NOT IN ('approve', 'reject') THEN
        RAISE EXCEPTION 'Invalid consent decision. Must be approve or reject.';
    END IF;

    SELECT * INTO v_corr
    FROM public.attendance_corrections
    WHERE consent_token_hash = public.fn_sha256_hex(btrim(COALESCE(p_token, '')))
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Invalid or unknown consent link.';
    END IF;

    -- Directive 1: Initiating leader can NEVER consent on behalf of the participant
    IF v_auth_uid IS NOT NULL AND v_auth_uid = v_corr.requested_by THEN
        RAISE EXCEPTION 'Self-consent violation: The leader who initiated this correction cannot consent on behalf of the participant.';
    END IF;

    IF v_corr.status <> 'pending_consent' THEN
        RAISE EXCEPTION 'This consent request is already % and can no longer be modified.', v_corr.status;
    END IF;

    IF v_corr.consent_expires_at < timezone('utc'::text, now()) THEN
        UPDATE public.attendance_corrections
        SET status = 'expired', updated_at = timezone('utc'::text, now())
        WHERE id = v_corr.id;

        RETURN jsonb_build_object(
            'success', FALSE,
            'status', 'expired',
            'error', 'This consent request has expired.'
        );
    END IF;

    IF v_corr.consent_attempts >= v_corr.max_consent_attempts THEN
        RETURN jsonb_build_object(
            'success', FALSE,
            'status', 'pending_consent',
            'error', 'Maximum verification attempts exceeded. Please request a fresh correction notice or System Administrator review.'
        );
    END IF;

    -- Require verified contact channel; if unverified, request stays pending (cannot self-approve on link alone)
    IF v_corr.verification_channel = 'unverified' OR v_corr.verified_contact_hash IS NULL THEN
        RETURN jsonb_build_object(
            'success', FALSE,
            'status', 'pending_consent',
            'error', 'Independent contact verification is unavailable on file for this participant. The request must remain pending or be escalated for System Administrator review.'
        );
    END IF;

    -- Require confirmation code match
    IF public.fn_sha256_hex(upper(btrim(COALESCE(p_confirmation_code, '')))) <> v_corr.confirmation_code_hash THEN
        UPDATE public.attendance_corrections
        SET consent_attempts = consent_attempts + 1,
            updated_at = timezone('utc'::text, now())
        WHERE id = v_corr.id;

        RETURN jsonb_build_object(
            'success', FALSE,
            'status', 'pending_consent',
            'error', 'Invalid confirmation code.',
            'attemptsRemaining', GREATEST(0, v_corr.max_consent_attempts - (v_corr.consent_attempts + 1))
        );
    END IF;

    -- Require matching DB-verified email or phone
    v_normalized_contact := public.fn_normalize_contact_for_hash(v_corr.verification_channel, p_contact_input);
    IF v_normalized_contact = '' OR public.fn_sha256_hex(v_normalized_contact) <> v_corr.verified_contact_hash THEN
        UPDATE public.attendance_corrections
        SET consent_attempts = consent_attempts + 1,
            updated_at = timezone('utc'::text, now())
        WHERE id = v_corr.id;

        RETURN jsonb_build_object(
            'success', FALSE,
            'status', 'pending_consent',
            'error', 'The entered ' || v_corr.verification_channel || ' does not match the verified contact on file.',
            'attemptsRemaining', GREATEST(0, v_corr.max_consent_attempts - (v_corr.consent_attempts + 1))
        );
    END IF;

    -- Require server-dispatched out-of-band channel OTP
    IF v_corr.channel_otp_hash IS NULL THEN
        RETURN jsonb_build_object(
            'success', FALSE,
            'status', 'pending_consent',
            'error', 'An out-of-band verification code has not yet been dispatched to the participant''s verified contact channel.'
        );
    END IF;

    IF v_corr.channel_otp_expires_at IS NULL OR v_corr.channel_otp_expires_at < timezone('utc'::text, now()) THEN
        RETURN jsonb_build_object(
            'success', FALSE,
            'status', 'pending_consent',
            'error', 'The channel verification code has expired. Please ask an authorized leader to resend the verification code.'
        );
    END IF;

    IF public.fn_sha256_hex(btrim(COALESCE(p_channel_otp, ''))) <> v_corr.channel_otp_hash THEN
        UPDATE public.attendance_corrections
        SET consent_attempts = consent_attempts + 1,
            channel_otp_attempts = channel_otp_attempts + 1,
            updated_at = timezone('utc'::text, now())
        WHERE id = v_corr.id;

        RETURN jsonb_build_object(
            'success', FALSE,
            'status', 'pending_consent',
            'error', 'Invalid verification code entered for the participant''s contact channel.',
            'attemptsRemaining', GREATEST(0, v_corr.max_consent_attempts - (v_corr.consent_attempts + 1))
        );
    END IF;

    v_evidence := jsonb_build_object(
        'verification_channel', v_corr.verification_channel,
        'masked_contact', v_corr.verified_contact_masked,
        'channel_otp_dispatched_at', v_corr.channel_otp_dispatched_at,
        'confirmed_at', timezone('utc'::text, now()),
        'auth_uid_present', (v_auth_uid IS NOT NULL),
        'client_metadata', COALESCE(p_client_metadata, '{}'::jsonb)
    );

    IF p_decision = 'reject' THEN
        UPDATE public.attendance_corrections
        SET status = 'rejected',
            participant_response = 'rejected',
            participant_response_note = NULLIF(btrim(COALESCE(p_note, '')), ''),
            consented_at = timezone('utc'::text, now()),
            consent_evidence = v_evidence,
            updated_at = timezone('utc'::text, now())
        WHERE id = v_corr.id;

        INSERT INTO public.audit_logs (
            actor_id,
            action,
            target_record_id,
            target_table,
            outcome,
            metadata
        )
        VALUES (
            NULL,
            'ATTENDANCE_CORRECTION_REJECTED_BY_PARTICIPANT',
            v_corr.id::text,
            'attendance_corrections',
            'success',
            jsonb_build_object(
                'correction_id', v_corr.id,
                'reason', v_corr.reason,
                'participant_note', p_note,
                'consent_evidence', v_evidence
            )
        );

        RETURN jsonb_build_object(
            'success', TRUE,
            'status', 'rejected',
            'correctionId', v_corr.id
        );
    END IF;

    -- Approve & apply correction non-destructively (must apply before locking as 'applied')
    v_apply_result := public.fn_apply_validated_attendance_correction(v_corr.id, v_corr.requested_by, FALSE);

    UPDATE public.attendance_corrections
    SET status = 'applied',
        participant_response = 'approved',
        participant_response_note = NULLIF(btrim(COALESCE(p_note, '')), ''),
        consented_at = timezone('utc'::text, now()),
        consent_evidence = v_evidence,
        applied_at = timezone('utc'::text, now()),
        applied_by = v_corr.requested_by,
        updated_at = timezone('utc'::text, now())
    WHERE id = v_corr.id;

    RETURN jsonb_build_object(
        'success', TRUE,
        'status', 'applied',
        'correctionId', v_corr.id,
        'applyResult', v_apply_result
    );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.rpc_respond_attendance_correction_consent(
    TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB
) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_respond_attendance_correction_consent(
    TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB
) TO anon, authenticated;

-- 6E. Administrator Override (Strictly system_admin only, audited without participant consent)
CREATE OR REPLACE FUNCTION public.rpc_apply_admin_attendance_correction_override(
    p_target_record_type TEXT,
    p_attendance_record_id UUID DEFAULT NULL,
    p_session_visitor_id UUID DEFAULT NULL,
    p_correction_type TEXT DEFAULT 'unit_reassignment',
    p_target_member_id UUID DEFAULT NULL,
    p_target_unit_id UUID DEFAULT NULL,
    p_target_classification TEXT DEFAULT NULL,
    p_target_attendee_name TEXT DEFAULT NULL,
    p_reason TEXT DEFAULT NULL,
    p_existing_correction_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
    v_caller_id UUID := auth.uid();
    v_corr RECORD;
    v_att RECORD;
    v_vis RECORD;
    v_session public.activity_sessions%ROWTYPE;
    v_target_member public.members%ROWTYPE;
    v_target_unit public.stake_units%ROWTYPE;
    v_old_unit_id UUID;
    v_old_unit_name TEXT;
    v_old_name TEXT;
    v_old_classification TEXT;
    v_old_member_id UUID := NULL;
    v_old_values JSONB;
    v_new_values JSONB;
    v_correction_id UUID;
    v_apply_result JSONB;
BEGIN
    IF v_caller_id IS NULL THEN
        RAISE EXCEPTION 'Authentication required.';
    END IF;

    IF NOT public.is_system_admin(v_caller_id) THEN
        RAISE EXCEPTION 'Permission denied. Only System Administrators can execute a consentless administrator override.';
    END IF;

    IF p_reason IS NULL OR char_length(btrim(p_reason)) < 5 THEN
        RAISE EXCEPTION 'A mandatory reason (minimum 5 characters) is required for an administrator override.';
    END IF;

    IF p_existing_correction_id IS NOT NULL THEN
        SELECT * INTO v_corr
        FROM public.attendance_corrections
        WHERE id = p_existing_correction_id
        FOR UPDATE;

        IF NOT FOUND OR v_corr.status <> 'pending_consent' THEN
            RAISE EXCEPTION 'Existing correction request not found or not pending.';
        END IF;

        v_correction_id := v_corr.id;

        UPDATE public.attendance_corrections
        SET is_admin_override = TRUE,
            reason = btrim(p_reason),
            updated_at = timezone('utc'::text, now())
        WHERE id = v_correction_id;
    ELSE
        IF p_target_record_type = 'member_attendance' THEN
            SELECT ar.*, m.full_name, su.unit_name
            INTO v_att
            FROM public.attendance_records ar
            JOIN public.members m ON m.id = ar.member_id
            LEFT JOIN public.stake_units su ON su.id = ar.recorded_unit_id
            WHERE ar.id = p_attendance_record_id;

            IF NOT FOUND OR v_att.is_voided THEN
                RAISE EXCEPTION 'Original member attendance record missing or already voided.';
            END IF;
            SELECT * INTO v_session FROM public.activity_sessions WHERE id = v_att.session_id;
            v_old_member_id := v_att.member_id;
            v_old_unit_id := v_att.recorded_unit_id;
            v_old_unit_name := v_att.unit_name;
            v_old_name := v_att.full_name;
            v_old_classification := 'member';
        ELSE
            SELECT sv.*, su.unit_name
            INTO v_vis
            FROM public.session_visitors sv
            LEFT JOIN public.stake_units su ON su.id = sv.inviting_unit_id
            WHERE sv.id = p_session_visitor_id;

            IF NOT FOUND OR v_vis.is_voided THEN
                RAISE EXCEPTION 'Original visitor attendance record missing or already voided.';
            END IF;
            SELECT * INTO v_session FROM public.activity_sessions WHERE id = v_vis.session_id;
            v_old_unit_id := v_vis.inviting_unit_id;
            v_old_unit_name := COALESCE(v_vis.unit_name, 'Unassigned Visitor');
            v_old_name := v_vis.full_name;
            v_old_classification := CASE WHEN v_vis.is_church_member THEN 'member' ELSE 'non_member' END;
        END IF;

        IF v_session.id IS NULL OR v_session.status = 'cancelled' OR v_session.cancelled_at IS NOT NULL THEN
            RAISE EXCEPTION 'Target session is invalid or cancelled.';
        END IF;

        IF p_target_unit_id IS NOT NULL THEN
            SELECT * INTO v_target_unit FROM public.stake_units WHERE id = p_target_unit_id AND is_active = TRUE;
            IF NOT FOUND THEN
                RAISE EXCEPTION 'Selected target Ward or Branch is invalid or inactive.';
            END IF;
        END IF;
        IF p_target_member_id IS NOT NULL THEN
            SELECT * INTO v_target_member FROM public.members WHERE id = p_target_member_id AND is_active = TRUE;
            IF NOT FOUND THEN
                RAISE EXCEPTION 'Selected target member record does not exist or is inactive.';
            END IF;
        END IF;

        v_old_values := jsonb_build_object(
            'attendeeName', v_old_name,
            'memberId', v_old_member_id,
            'unitId', v_old_unit_id,
            'unitName', v_old_unit_name,
            'classification', v_old_classification
        );

        v_new_values := jsonb_build_object(
            'attendeeName', COALESCE(NULLIF(btrim(p_target_attendee_name), ''), v_target_member.full_name, v_old_name),
            'memberId', COALESCE(p_target_member_id, CASE WHEN COALESCE(p_target_classification, v_old_classification) = 'non_member' THEN NULL ELSE v_old_member_id END),
            'unitId', COALESCE(p_target_unit_id, v_target_member.home_unit_id, v_old_unit_id),
            'unitName', COALESCE(v_target_unit.unit_name, v_old_unit_name),
            'classification', COALESCE(p_target_classification, v_old_classification)
        );

        INSERT INTO public.attendance_corrections (
            target_record_type,
            attendance_record_id,
            session_visitor_id,
            session_id,
            correction_type,
            old_values,
            new_values,
            target_member_id,
            target_unit_id,
            target_classification,
            target_attendee_name,
            reason,
            status,
            is_admin_override,
            requested_by,
            requested_by_role,
            verification_channel
        )
        VALUES (
            p_target_record_type,
            CASE WHEN p_target_record_type = 'member_attendance' THEN p_attendance_record_id ELSE NULL END,
            CASE WHEN p_target_record_type = 'visitor_attendance' THEN p_session_visitor_id ELSE NULL END,
            v_session.id,
            p_correction_type,
            v_old_values,
            v_new_values,
            p_target_member_id,
            p_target_unit_id,
            p_target_classification,
            NULLIF(btrim(p_target_attendee_name), ''),
            btrim(p_reason),
            'pending_consent',
            TRUE,
            v_caller_id,
            'system_admin',
            'unverified'
        )
        RETURNING id INTO v_correction_id;
    END IF;

    v_apply_result := public.fn_apply_validated_attendance_correction(v_correction_id, v_caller_id, TRUE);

    UPDATE public.attendance_corrections
    SET status = 'applied_admin_override',
        applied_at = timezone('utc'::text, now()),
        applied_by = v_caller_id,
        consent_evidence = jsonb_build_object(
            'override_actor_id', v_caller_id,
            'override_reason', btrim(p_reason),
            'override_timestamp', timezone('utc'::text, now())
        ),
        updated_at = timezone('utc'::text, now())
    WHERE id = v_correction_id;

    RETURN jsonb_build_object(
        'success', TRUE,
        'status', 'applied_admin_override',
        'correctionId', v_correction_id,
        'isAdminOverride', TRUE,
        'applyResult', v_apply_result
    );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.rpc_apply_admin_attendance_correction_override(
    TEXT, UUID, UUID, TEXT, UUID, UUID, TEXT, TEXT, TEXT, UUID
) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_apply_admin_attendance_correction_override(
    TEXT, UUID, UUID, TEXT, UUID, UUID, TEXT, TEXT, TEXT, UUID
) TO authenticated;

-- 6F. Cancel a pending correction request
CREATE OR REPLACE FUNCTION public.rpc_cancel_attendance_correction_request(
    p_correction_id UUID,
    p_reason TEXT DEFAULT 'Cancelled by authorized leader'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_caller_id UUID := auth.uid();
    v_corr RECORD;
BEGIN
    IF v_caller_id IS NULL THEN
        RAISE EXCEPTION 'Authentication required.';
    END IF;

    SELECT * INTO v_corr
    FROM public.attendance_corrections
    WHERE id = p_correction_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Correction request not found.';
    END IF;

    IF v_corr.status <> 'pending_consent' THEN
        RAISE EXCEPTION 'Only pending_consent requests can be cancelled.';
    END IF;

    IF v_corr.requested_by <> v_caller_id AND NOT public.is_system_admin(v_caller_id) THEN
        RAISE EXCEPTION 'Permission denied. Only the initiating leader or System Administrator may cancel this request.';
    END IF;

    UPDATE public.attendance_corrections
    SET status = 'cancelled',
        participant_response_note = NULLIF(btrim(COALESCE(p_reason, '')), ''),
        updated_at = timezone('utc'::text, now())
    WHERE id = p_correction_id;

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
        'ATTENDANCE_CORRECTION_CANCELLED',
        p_correction_id::text,
        'attendance_corrections',
        'success',
        jsonb_build_object('reason', p_reason)
    );

    RETURN jsonb_build_object('success', TRUE, 'status', 'cancelled', 'correctionId', p_correction_id);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.rpc_cancel_attendance_correction_request(UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_cancel_attendance_correction_request(UUID, TEXT) TO authenticated;

COMMIT;
