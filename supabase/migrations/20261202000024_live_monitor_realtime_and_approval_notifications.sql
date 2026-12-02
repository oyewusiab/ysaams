-- ============================================================================
-- YSA Attendance Management System (YSA AMS)
-- Stake: Abeokuta Nigeria Obantoko Stake
-- Migration: 20261202000024_live_monitor_realtime_and_approval_notifications.sql
-- Depends On:
--   - 20261128000022_participant_duplicate_reconciliation.sql
--   - 20261201000023_survey_lifecycle_and_duplicate_approval_workflow.sql
-- ============================================================================
-- Additive corrective migration (review locally before production execution):
--   1. Ensures public.attendance_records and public.session_visitors are
--      included in supabase_realtime publication for live session monitoring.
--   2. Enhances duplicate approval request routing:
--      - Allows Bishops and Branch Presidents to escalate cross-unit cases
--        while continuing direct reconciliation within their own unit.
--      - Populates rich persistent notification metadata (request type,
--        requesting leader, ward/branch, submission date, description,
--        action required, reference code, and deep-link target).
--   3. Enriches rpc_list_duplicate_approval_requests with requester/reviewer
--      names, unit names, case details, reference code, and server-verified
--      can_approve flag; fixes dual-role approver evaluation.
--   4. Hardens rpc_review_duplicate_approval_request for dual-role support,
--      rich audit metadata, requester outcome notifications, and automatic
--      notification read sync for the acting approver.
--   5. Adds rpc_mark_all_notifications_read() for bulk notification hygiene.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- PART 1: SUPABASE REALTIME PUBLICATION FOR LIVE SESSION MONITOR
-- ----------------------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    IF NOT EXISTS (
      SELECT 1
      FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = 'attendance_records'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.attendance_records;
    END IF;

    IF NOT EXISTS (
      SELECT 1
      FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = 'session_visitors'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.session_visitors;
    END IF;

    IF NOT EXISTS (
      SELECT 1
      FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = 'user_notifications'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.user_notifications;
    END IF;
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- PART 2: ENHANCED APPROVAL REQUEST CREATION & RICH PERSISTENT NOTIFICATIONS
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_create_duplicate_approval_request(
  p_duplicate_case_id UUID,
  p_reason TEXT,
  p_merge_payload JSONB DEFAULT NULL,
  p_evidence JSONB DEFAULT '{}'::jsonb
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_caller UUID := auth.uid();
  v_caller_name TEXT;
  v_caller_role TEXT;
  v_case public.participant_duplicate_cases%ROWTYPE;
  v_unit_id UUID := NULL;
  v_unit_name TEXT := NULL;
  v_case_unit_names TEXT[] := '{}';
  v_unit_summary TEXT := 'Stake Wide';
  v_request_type TEXT;
  v_request_type_label TEXT;
  v_request_id UUID;
  v_reference_code TEXT;
  v_clean_reason TEXT := NULLIF(btrim(COALESCE(p_reason, '')), '');
  v_short_description TEXT;
  v_submitted_at TIMESTAMPTZ := timezone('utc', now());
  v_target_path TEXT;
  v_recipient RECORD;
  v_notified_count INT := 0;
BEGIN
  IF v_caller IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;
  IF v_clean_reason IS NULL OR char_length(v_clean_reason) < 5 THEN
    RAISE EXCEPTION 'A reason of at least 5 characters is required.';
  END IF;

  SELECT full_name INTO v_caller_name
  FROM public.user_profiles
  WHERE id = v_caller AND account_status = 'active';

  IF v_caller_name IS NULL THEN
    RAISE EXCEPTION 'Active leadership profile required.';
  END IF;

  SELECT * INTO v_case
  FROM public.participant_duplicate_cases
  WHERE id = p_duplicate_case_id
  FOR SHARE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Duplicate case not found.';
  END IF;
  IF v_case.status IN ('merged', 'dismissed', 'reversed') THEN
    RAISE EXCEPTION 'This duplicate case is not eligible for approval.';
  END IF;

  -- Resolve canonical requesting role
  SELECT role_name INTO v_caller_role
  FROM public.user_roles
  WHERE user_id = v_caller
  ORDER BY CASE role_name
    WHEN 'ward_clerk' THEN 1
    WHEN 'branch_clerk' THEN 2
    WHEN 'bishop' THEN 3
    WHEN 'branch_president' THEN 4
    WHEN 'ysa_leader' THEN 5
    WHEN 'stake_clerk' THEN 6
    WHEN 'stake_presidency' THEN 7
    WHEN 'system_admin' THEN 8
    ELSE 99
  END
  LIMIT 1;

  IF v_caller_role IN ('ward_clerk', 'branch_clerk') THEN
    SELECT uua.unit_id INTO v_unit_id
    FROM public.user_unit_assignments uua
    JOIN public.user_roles ur ON ur.user_id = uua.user_id
    WHERE uua.user_id = v_caller
      AND uua.assigned_role = v_caller_role
      AND ur.role_name = v_caller_role
    LIMIT 1;

    IF v_unit_id IS NULL OR (
      COALESCE(array_length(v_case.unit_ids, 1), 0) > 0
      AND NOT (v_unit_id = ANY(v_case.unit_ids))
    ) THEN
      RAISE EXCEPTION 'Permission denied: This request falls outside your assigned unit scope.';
    END IF;

    IF COALESCE(array_length(v_case.unit_ids, 1), 0) > 1 THEN
      v_request_type := 'cross_unit';
      v_unit_id := NULL;
    ELSE
      v_request_type := 'unit_clerk';
    END IF;
  ELSIF v_caller_role IN ('bishop', 'branch_president') THEN
    -- Bishops and Branch Presidents reconcile ordinary same-unit cases directly;
    -- cross-unit cases are escalated to Stake Presidency / System Administrator.
    SELECT uua.unit_id INTO v_unit_id
    FROM public.user_unit_assignments uua
    JOIN public.user_roles ur ON ur.user_id = uua.user_id
    WHERE uua.user_id = v_caller
      AND uua.assigned_role = v_caller_role
      AND ur.role_name = v_caller_role
    LIMIT 1;

    IF v_unit_id IS NULL THEN
      RAISE EXCEPTION 'Permission denied: No unit assignment found for your leadership role.';
    END IF;

    IF COALESCE(array_length(v_case.unit_ids, 1), 0) <= 1
       AND (COALESCE(array_length(v_case.unit_ids, 1), 0) = 0 OR v_unit_id = ANY(v_case.unit_ids)) THEN
      RAISE EXCEPTION 'As the unit leader, you are authorized to reconcile same-unit duplicates directly without Stake Presidency approval.';
    END IF;

    v_request_type := 'cross_unit';
    v_unit_id := NULL;
  ELSIF v_caller_role IN ('ysa_leader', 'stake_clerk') THEN
    IF COALESCE(array_length(v_case.unit_ids, 1), 0) > 1 THEN
      v_request_type := 'cross_unit';
    ELSE
      v_request_type := 'stake_escalation';
      IF COALESCE(array_length(v_case.unit_ids, 1), 0) = 1 THEN
        v_unit_id := v_case.unit_ids[1];
      END IF;
    END IF;
  ELSE
    RAISE EXCEPTION 'Only clerks and authorized escalation roles may submit approval requests.';
  END IF;

  -- Resolve human-readable unit names
  IF v_unit_id IS NOT NULL THEN
    SELECT unit_name INTO v_unit_name
    FROM public.stake_units
    WHERE id = v_unit_id;
  END IF;

  IF COALESCE(array_length(v_case.unit_ids, 1), 0) > 0 THEN
    SELECT COALESCE(array_agg(su.unit_name ORDER BY su.unit_name), '{}')
    INTO v_case_unit_names
    FROM public.stake_units su
    WHERE su.id = ANY(v_case.unit_ids);
  END IF;

  v_unit_summary := COALESCE(
    v_unit_name,
    NULLIF(array_to_string(v_case_unit_names, ', '), ''),
    'Stake Wide'
  );

  v_request_type_label := CASE v_request_type
    WHEN 'unit_clerk' THEN 'Unit Duplicate Reconciliation'
    WHEN 'cross_unit' THEN 'Cross-Unit Duplicate Escalation'
    ELSE 'Stake Duplicate Reconciliation Escalation'
  END;

  v_short_description := CASE
    WHEN char_length(v_clean_reason) > 140 THEN left(v_clean_reason, 137) || '...'
    ELSE v_clean_reason
  END;

  INSERT INTO public.participant_duplicate_approval_requests (
    duplicate_case_id,
    request_type,
    unit_id,
    requested_by,
    requested_by_role,
    reason,
    participant_refs,
    merge_payload,
    evidence,
    created_at,
    updated_at
  ) VALUES (
    p_duplicate_case_id,
    v_request_type,
    v_unit_id,
    v_caller,
    v_caller_role,
    v_clean_reason,
    v_case.participant_refs,
    p_merge_payload,
    COALESCE(p_evidence, '{}'::jsonb),
    v_submitted_at,
    v_submitted_at
  )
  RETURNING id INTO v_request_id;

  v_reference_code := 'DUP-REQ-' || upper(left(v_request_id::text, 8));
  v_target_path := '/la/reports?section=adjustments&subtab=reconciliation&tab=pending&requestId=' || v_request_id::text;

  -- Notify the appropriate authorized approver(s), never the requester themselves
  IF v_request_type = 'unit_clerk' THEN
    FOR v_recipient IN
      SELECT DISTINCT ur.user_id
      FROM public.user_roles ur
      JOIN public.user_unit_assignments uua ON uua.user_id = ur.user_id
      JOIN public.user_profiles up ON up.id = ur.user_id
      WHERE ur.role_name = (
        CASE WHEN v_caller_role = 'ward_clerk' THEN 'bishop' ELSE 'branch_president' END
      )
        AND uua.unit_id = v_unit_id
        AND uua.assigned_role = ur.role_name
        AND up.account_status = 'active'
        AND ur.user_id <> v_caller
    LOOP
      INSERT INTO public.user_notifications (
        recipient_user_id,
        notification_type,
        title,
        message,
        entity_type,
        entity_id,
        metadata
      ) VALUES (
        v_recipient.user_id,
        'duplicate_approval_requested',
        v_request_type_label || ' — Action Required',
        v_caller_name || ' (' || replace(v_caller_role, '_', ' ') || ', ' || v_unit_summary || ') submitted request ' || v_reference_code || ': ' || v_short_description,
        'participant_duplicate_approval_request',
        v_request_id,
        jsonb_build_object(
          'request_id', v_request_id,
          'reference_code', v_reference_code,
          'request_type', v_request_type,
          'request_type_label', v_request_type_label,
          'requested_by', v_caller,
          'requested_by_name', v_caller_name,
          'requested_by_role', v_caller_role,
          'unit_id', v_unit_id,
          'unit_name', v_unit_summary,
          'unit_names', to_jsonb(v_case_unit_names),
          'submitted_at', v_submitted_at,
          'short_description', v_short_description,
          'action_required', 'Review and approve or reject this duplicate reconciliation request.',
          'duplicate_case_id', p_duplicate_case_id,
          'target_path', v_target_path
        )
      );
      v_notified_count := v_notified_count + 1;
    END LOOP;
  ELSE
    FOR v_recipient IN
      SELECT DISTINCT ur.user_id
      FROM public.user_roles ur
      JOIN public.user_profiles up ON up.id = ur.user_id
      WHERE ur.role_name IN ('stake_presidency', 'system_admin')
        AND up.account_status = 'active'
        AND ur.user_id <> v_caller
    LOOP
      INSERT INTO public.user_notifications (
        recipient_user_id,
        notification_type,
        title,
        message,
        entity_type,
        entity_id,
        metadata
      ) VALUES (
        v_recipient.user_id,
        'duplicate_approval_requested',
        v_request_type_label || ' — Action Required',
        v_caller_name || ' (' || replace(v_caller_role, '_', ' ') || ', ' || v_unit_summary || ') submitted request ' || v_reference_code || ': ' || v_short_description,
        'participant_duplicate_approval_request',
        v_request_id,
        jsonb_build_object(
          'request_id', v_request_id,
          'reference_code', v_reference_code,
          'request_type', v_request_type,
          'request_type_label', v_request_type_label,
          'requested_by', v_caller,
          'requested_by_name', v_caller_name,
          'requested_by_role', v_caller_role,
          'unit_id', v_unit_id,
          'unit_name', v_unit_summary,
          'unit_names', to_jsonb(v_case_unit_names),
          'submitted_at', v_submitted_at,
          'short_description', v_short_description,
          'action_required', 'Review and approve or reject this stake-level duplicate reconciliation request.',
          'duplicate_case_id', p_duplicate_case_id,
          'target_path', v_target_path
        )
      );
      v_notified_count := v_notified_count + 1;
    END LOOP;
  END IF;

  INSERT INTO public.audit_logs (
    actor_id,
    action,
    target_record_id,
    target_table,
    outcome,
    metadata
  ) VALUES (
    v_caller,
    'DUPLICATE_APPROVAL_REQUEST_CREATED',
    v_request_id::text,
    'participant_duplicate_approval_requests',
    'success',
    jsonb_build_object(
      'reference_code', v_reference_code,
      'duplicate_case_id', p_duplicate_case_id,
      'request_type', v_request_type,
      'requested_by', v_caller,
      'requested_by_name', v_caller_name,
      'requested_by_role', v_caller_role,
      'unit_id', v_unit_id,
      'unit_name', v_unit_summary,
      'reason', v_clean_reason,
      'notified_approver_count', v_notified_count
    )
  );

  UPDATE public.participant_duplicate_cases
  SET status = 'under_review', updated_at = v_submitted_at
  WHERE id = p_duplicate_case_id;

  RETURN jsonb_build_object(
    'success', TRUE,
    'requestId', v_request_id,
    'referenceCode', v_reference_code,
    'requestType', v_request_type,
    'status', 'pending',
    'notifiedApprovers', v_notified_count
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.rpc_create_duplicate_approval_request(UUID, TEXT, JSONB, JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_create_duplicate_approval_request(UUID, TEXT, JSONB, JSONB) TO authenticated;

-- ----------------------------------------------------------------------------
-- PART 3: ENRICHED APPROVAL REQUEST LISTING WITH SERVER-VERIFIED CAN_APPROVE
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_list_duplicate_approval_requests()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
SET search_path = public, pg_temp
AS $$
DECLARE
  v_caller UUID := auth.uid();
  v_is_stake_approver BOOLEAN;
  v_result JSONB;
BEGIN
  IF v_caller IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  v_is_stake_approver := EXISTS (
    SELECT 1
    FROM public.user_roles ur
    JOIN public.user_profiles up ON up.id = ur.user_id
    WHERE ur.user_id = v_caller
      AND up.account_status = 'active'
      AND ur.role_name IN ('system_admin', 'stake_presidency')
  );

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', r.id,
        'reference_code', 'DUP-REQ-' || upper(left(r.id::text, 8)),
        'duplicate_case_id', r.duplicate_case_id,
        'request_type', r.request_type,
        'unit_id', r.unit_id,
        'unit_name', COALESCE(
          su.unit_name,
          NULLIF((
            SELECT string_agg(csu.unit_name, ', ' ORDER BY csu.unit_name)
            FROM public.stake_units csu
            WHERE csu.id = ANY(COALESCE(dc.unit_ids, '{}'))
          ), ''),
          'Stake Wide'
        ),
        'case_unit_ids', COALESCE(to_jsonb(dc.unit_ids), '[]'::jsonb),
        'requested_by', r.requested_by,
        'requested_by_name', COALESCE(req_up.full_name, 'Leader'),
        'requested_by_role', r.requested_by_role,
        'reason', r.reason,
        'participant_refs', r.participant_refs,
        'merge_payload', r.merge_payload,
        'evidence', r.evidence,
        'status', r.status,
        'reviewed_by', r.reviewed_by,
        'reviewed_by_name', rev_up.full_name,
        'reviewed_at', r.reviewed_at,
        'rejection_reason', r.rejection_reason,
        'merge_event_id', r.merge_event_id,
        'created_at', r.created_at,
        'updated_at', r.updated_at,
        'can_approve', (
          r.status = 'pending'
          AND r.requested_by <> v_caller
          AND (
            (
              r.request_type IN ('stake_escalation', 'cross_unit')
              AND v_is_stake_approver
            )
            OR (
              r.request_type = 'unit_clerk'
              AND r.unit_id IS NOT NULL
              AND EXISTS (
                SELECT 1
                FROM public.user_roles ur
                JOIN public.user_unit_assignments uua ON uua.user_id = ur.user_id
                JOIN public.user_profiles up ON up.id = ur.user_id
                WHERE ur.user_id = v_caller
                  AND up.account_status = 'active'
                  AND ur.role_name IN ('bishop', 'branch_president')
                  AND uua.unit_id = r.unit_id
                  AND uua.assigned_role = ur.role_name
              )
            )
          )
        )
      )
      ORDER BY
        CASE WHEN r.status = 'pending' THEN 0 ELSE 1 END,
        r.created_at DESC
    ),
    '[]'::jsonb
  )
  INTO v_result
  FROM public.participant_duplicate_approval_requests r
  LEFT JOIN public.participant_duplicate_cases dc ON dc.id = r.duplicate_case_id
  LEFT JOIN public.stake_units su ON su.id = r.unit_id
  LEFT JOIN public.user_profiles req_up ON req_up.id = r.requested_by
  LEFT JOIN public.user_profiles rev_up ON rev_up.id = r.reviewed_by
  WHERE
    r.requested_by = v_caller
    OR r.reviewed_by = v_caller
    OR (
      v_is_stake_approver
      AND r.request_type IN ('stake_escalation', 'cross_unit')
    )
    OR (
      r.request_type = 'unit_clerk'
      AND r.unit_id IS NOT NULL
      AND EXISTS (
        SELECT 1
        FROM public.user_roles ur
        JOIN public.user_unit_assignments uua ON uua.user_id = ur.user_id
        JOIN public.user_profiles up ON up.id = ur.user_id
        WHERE ur.user_id = v_caller
          AND up.account_status = 'active'
          AND ur.role_name IN ('bishop', 'branch_president')
          AND uua.unit_id = r.unit_id
          AND uua.assigned_role = ur.role_name
      )
    );

  RETURN v_result;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.rpc_list_duplicate_approval_requests() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_list_duplicate_approval_requests() TO authenticated;

-- ----------------------------------------------------------------------------
-- PART 4: HARDENED DUAL-ROLE REVIEW & EXECUTION RPC + FULL AUDIT TRAIL
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_review_duplicate_approval_request(
  p_request_id UUID,
  p_decision TEXT,
  p_rejection_reason TEXT DEFAULT NULL,
  p_merge_payload JSONB DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_caller UUID := auth.uid();
  v_caller_name TEXT;
  v_request public.participant_duplicate_approval_requests%ROWTYPE;
  v_case public.participant_duplicate_cases%ROWTYPE;
  v_approver_role TEXT := NULL;
  v_now TIMESTAMPTZ := timezone('utc', now());
  v_rejection TEXT := NULLIF(btrim(COALESCE(p_rejection_reason, '')), '');
  v_reference_code TEXT;
  v_unit_name TEXT;
  v_target_path TEXT;
  v_payload JSONB;
  v_first_ref JSONB;
  v_duplicate_refs JSONB;
  v_field_selections JSONB;
  v_member public.members%ROWTYPE;
  v_merge_result JSONB;
BEGIN
  IF v_caller IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;
  IF p_decision NOT IN ('approved', 'rejected') THEN
    RAISE EXCEPTION 'Invalid decision.';
  END IF;

  SELECT full_name INTO v_caller_name
  FROM public.user_profiles
  WHERE id = v_caller AND account_status = 'active';

  IF v_caller_name IS NULL THEN
    RAISE EXCEPTION 'Active leadership profile required.';
  END IF;

  -- Lock request row first to guarantee exactly-once review and prevent double approval/execution
  SELECT * INTO v_request
  FROM public.participant_duplicate_approval_requests
  WHERE id = p_request_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Approval request not found.';
  END IF;
  IF v_request.status <> 'pending' THEN
    RAISE EXCEPTION 'This approval request has already been processed (status: %).', v_request.status;
  END IF;
  IF v_request.requested_by = v_caller THEN
    RAISE EXCEPTION 'A requester cannot approve or reject their own request.';
  END IF;

  -- Evaluate caller authorization directly against the request's scope & type (supports dual-role accounts)
  IF v_request.request_type = 'unit_clerk' THEN
    IF v_request.unit_id IS NULL THEN
      RAISE EXCEPTION 'Permission denied: Unit-level request is missing unit scope.';
    END IF;

    SELECT ur.role_name INTO v_approver_role
    FROM public.user_roles ur
    JOIN public.user_unit_assignments uua ON uua.user_id = ur.user_id
    WHERE ur.user_id = v_caller
      AND ur.role_name IN ('bishop', 'branch_president')
      AND uua.unit_id = v_request.unit_id
      AND uua.assigned_role = ur.role_name
    ORDER BY CASE ur.role_name WHEN 'bishop' THEN 1 ELSE 2 END
    LIMIT 1;

    IF v_approver_role IS NULL THEN
      RAISE EXCEPTION 'Permission denied: Ordinary unit-clerk requests must be reviewed by the responsible unit Bishop or Branch President.';
    END IF;
  ELSIF v_request.request_type IN ('stake_escalation', 'cross_unit') THEN
    SELECT ur.role_name INTO v_approver_role
    FROM public.user_roles ur
    WHERE ur.user_id = v_caller
      AND ur.role_name IN ('system_admin', 'stake_presidency')
    ORDER BY CASE ur.role_name WHEN 'system_admin' THEN 1 ELSE 2 END
    LIMIT 1;

    IF v_approver_role IS NULL THEN
      RAISE EXCEPTION 'Permission denied: Cross-unit and stake-level requests require Stake Presidency or System Administrator approval.';
    END IF;
  ELSE
    RAISE EXCEPTION 'Permission denied.';
  END IF;

  v_reference_code := 'DUP-REQ-' || upper(left(p_request_id::text, 8));
  v_target_path := '/la/reports?section=adjustments&subtab=reconciliation&tab=pending&requestId=' || p_request_id::text;

  IF v_request.unit_id IS NOT NULL THEN
    SELECT unit_name INTO v_unit_name FROM public.stake_units WHERE id = v_request.unit_id;
  END IF;
  v_unit_name := COALESCE(v_unit_name, 'Stake Wide');

  IF p_decision = 'rejected' THEN
    IF v_rejection IS NULL OR char_length(v_rejection) < 5 THEN
      RAISE EXCEPTION 'A rejection reason of at least 5 characters is required.';
    END IF;

    UPDATE public.participant_duplicate_approval_requests
    SET status = 'rejected',
        reviewed_by = v_caller,
        reviewed_at = v_now,
        rejection_reason = v_rejection,
        updated_at = v_now
    WHERE id = p_request_id;

    UPDATE public.participant_duplicate_cases
    SET status = 'open',
        updated_at = v_now
    WHERE id = v_request.duplicate_case_id
      AND status = 'under_review';

    UPDATE public.user_notifications
    SET is_read = TRUE, read_at = COALESCE(read_at, v_now)
    WHERE recipient_user_id = v_caller
      AND entity_type = 'participant_duplicate_approval_request'
      AND entity_id = p_request_id;

    INSERT INTO public.user_notifications (
      recipient_user_id,
      notification_type,
      title,
      message,
      entity_type,
      entity_id,
      metadata
    ) VALUES (
      v_request.requested_by,
      'duplicate_approval_rejected',
      'Duplicate reconciliation request rejected (' || v_reference_code || ')',
      v_caller_name || ' rejected your request (' || v_unit_name || '). Reason: ' || v_rejection,
      'participant_duplicate_approval_request',
      p_request_id,
      jsonb_build_object(
        'request_id', p_request_id,
        'reference_code', v_reference_code,
        'request_type', v_request.request_type,
        'reviewed_by', v_caller,
        'reviewed_by_name', v_caller_name,
        'unit_name', v_unit_name,
        'submitted_at', v_request.created_at,
        'decision_at', v_now,
        'rejection_reason', v_rejection,
        'short_description', v_rejection,
        'action_required', 'Review the rejection reason before taking further action.',
        'target_path', v_target_path
      )
    );

    INSERT INTO public.audit_logs (
      actor_id,
      action,
      target_record_id,
      target_table,
      outcome,
      metadata
    ) VALUES (
      v_caller,
      'DUPLICATE_APPROVAL_REJECTED',
      p_request_id::text,
      'participant_duplicate_approval_requests',
      'success',
      jsonb_build_object(
        'reference_code', v_reference_code,
        'duplicate_case_id', v_request.duplicate_case_id,
        'request_type', v_request.request_type,
        'requested_by', v_request.requested_by,
        'requested_at', v_request.created_at,
        'approver_id', v_caller,
        'approver_role', v_approver_role,
        'decision', 'rejected',
        'decision_at', v_now,
        'reason', v_rejection,
        'execution_outcome', 'rejected_no_merge_executed'
      )
    );

    RETURN jsonb_build_object(
      'success', TRUE,
      'status', 'rejected',
      'referenceCode', v_reference_code
    );
  END IF;

  -- Approved: lock duplicate case to guarantee idempotency and prevent duplicate execution
  SELECT * INTO v_case
  FROM public.participant_duplicate_cases
  WHERE id = v_request.duplicate_case_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Duplicate case not found.';
  END IF;
  IF v_case.status = 'merged' THEN
    RAISE EXCEPTION 'This duplicate case has already been reconciled.';
  END IF;
  IF v_request.merge_event_id IS NOT NULL THEN
    RAISE EXCEPTION 'This approval request has already been executed.';
  END IF;

  v_payload := COALESCE(p_merge_payload, v_request.merge_payload);
  IF v_payload IS NULL
     OR v_payload->'survivingRef' IS NULL
     OR v_payload->'duplicateRefs' IS NULL
     OR jsonb_array_length(COALESCE(v_payload->'duplicateRefs', '[]'::jsonb)) < 1 THEN
    v_first_ref := CASE
      WHEN jsonb_array_length(v_case.participant_refs) > 0 THEN v_case.participant_refs->0
      ELSE NULL
    END;

    SELECT COALESCE(jsonb_agg(ref.value ORDER BY ref.ordinality), '[]'::jsonb)
    INTO v_duplicate_refs
    FROM jsonb_array_elements(v_case.participant_refs) WITH ORDINALITY AS ref(value, ordinality)
    WHERE ref.ordinality > 1;

    IF v_first_ref IS NULL OR jsonb_array_length(v_duplicate_refs) < 1 THEN
      RAISE EXCEPTION 'Approved reconciliation is missing valid participant references.';
    END IF;

    v_field_selections := '{}'::jsonb;
    IF v_first_ref->>'kind' = 'member' THEN
      SELECT * INTO v_member FROM public.members WHERE id = (v_first_ref->>'memberId')::UUID;
      IF FOUND THEN
        v_field_selections := jsonb_build_object(
          'fullName', v_member.full_name,
          'preferredName', v_member.preferred_name,
          'homeUnitId', v_member.home_unit_id,
          'classification', v_member.membership_classification,
          'phoneNumber', v_member.phone_number,
          'email', v_member.email,
          'memberNumber', v_member.member_number,
          'gender', v_member.gender
        );
      END IF;
    END IF;

    v_payload := jsonb_build_object(
      'survivingRef', v_first_ref,
      'duplicateRefs', v_duplicate_refs,
      'fieldSelections', v_field_selections
    );
  END IF;

  SELECT public.rpc_execute_participant_merge(
    v_payload->'survivingRef',
    v_payload->'duplicateRefs',
    COALESCE(v_payload->'fieldSelections', '{}'::jsonb),
    v_request.reason,
    'user_submitted',
    v_request.duplicate_case_id
  ) INTO v_merge_result;

  UPDATE public.participant_duplicate_approval_requests
  SET status = 'approved',
      reviewed_by = v_caller,
      reviewed_at = v_now,
      merge_event_id = NULLIF(v_merge_result->>'mergeEventId', '')::UUID,
      updated_at = v_now
  WHERE id = p_request_id;

  UPDATE public.user_notifications
  SET is_read = TRUE, read_at = COALESCE(read_at, v_now)
  WHERE recipient_user_id = v_caller
    AND entity_type = 'participant_duplicate_approval_request'
    AND entity_id = p_request_id;

  INSERT INTO public.user_notifications (
    recipient_user_id,
    notification_type,
    title,
    message,
    entity_type,
    entity_id,
    metadata
  ) VALUES (
    v_request.requested_by,
    'duplicate_approval_completed',
    'Duplicate reconciliation approved (' || v_reference_code || ')',
    v_caller_name || ' approved and completed your duplicate reconciliation request (' || v_unit_name || ').',
    'participant_duplicate_approval_request',
    p_request_id,
    jsonb_build_object(
      'request_id', p_request_id,
      'reference_code', v_reference_code,
      'request_type', v_request.request_type,
      'reviewed_by', v_caller,
      'reviewed_by_name', v_caller_name,
      'unit_name', v_unit_name,
      'submitted_at', v_request.created_at,
      'decision_at', v_now,
      'merge_event_id', v_merge_result->>'mergeEventId',
      'short_description', 'Reconciliation executed cleanly and historical attendance preserved.',
      'action_required', 'No further action required. View merge history for details.',
      'target_path', v_target_path
    )
  );

  INSERT INTO public.audit_logs (
    actor_id,
    action,
    target_record_id,
    target_table,
    outcome,
    metadata
  ) VALUES (
    v_caller,
    'DUPLICATE_APPROVAL_APPROVED',
    p_request_id::text,
    'participant_duplicate_approval_requests',
    'success',
    jsonb_build_object(
      'reference_code', v_reference_code,
      'duplicate_case_id', v_request.duplicate_case_id,
      'request_type', v_request.request_type,
      'requested_by', v_request.requested_by,
      'requested_at', v_request.created_at,
      'approver_id', v_caller,
      'approver_role', v_approver_role,
      'decision', 'approved',
      'decision_at', v_now,
      'reason', v_request.reason,
      'merge_event_id', v_merge_result->>'mergeEventId',
      'execution_outcome', 'merged_successfully'
    )
  );

  RETURN jsonb_build_object(
    'success', TRUE,
    'status', 'approved',
    'referenceCode', v_reference_code,
    'mergeResult', v_merge_result
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.rpc_review_duplicate_approval_request(UUID, TEXT, TEXT, JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_review_duplicate_approval_request(UUID, TEXT, TEXT, JSONB) TO authenticated;

-- ----------------------------------------------------------------------------
-- PART 5: BULK MARK-ALL-READ NOTIFICATION RPC
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_mark_all_notifications_read()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_caller UUID := auth.uid();
  v_count INT := 0;
BEGIN
  IF v_caller IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  UPDATE public.user_notifications
  SET is_read = TRUE,
      read_at = COALESCE(read_at, timezone('utc', now()))
  WHERE recipient_user_id = v_caller
    AND is_read = FALSE;

  GET DIAGNOSTICS v_count = ROW_COUNT;

  RETURN jsonb_build_object('success', TRUE, 'updatedCount', v_count);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.rpc_mark_all_notifications_read() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_mark_all_notifications_read() TO authenticated;

COMMIT;
