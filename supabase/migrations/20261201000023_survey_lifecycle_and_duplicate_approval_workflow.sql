-- Migration: 20261201000023_survey_lifecycle_and_duplicate_approval_workflow.sql
-- Additive corrective migration. It does not remove or rebuild existing reconciliation infrastructure.

BEGIN;

-- -----------------------------------------------------------------------------
-- 1. Survey lifecycle: persisted close/reopen audit fields and status RPC
-- -----------------------------------------------------------------------------
ALTER TABLE public.gathering_place_assessments
  ADD COLUMN IF NOT EXISTS closed_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS reopened_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS reopened_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS lifecycle_reason TEXT;

-- Remove direct authenticated table writes for lifecycle changes. Status changes now use the audited RPC.
DROP POLICY IF EXISTS policy_gp_assessments_manage ON public.gathering_place_assessments;
CREATE POLICY policy_gp_assessments_manage
  ON public.gathering_place_assessments
  FOR ALL
  TO authenticated
  USING (FALSE)
  WITH CHECK (FALSE);

DROP FUNCTION IF EXISTS public.update_gathering_place_assessment_status(UUID, TEXT);

CREATE OR REPLACE FUNCTION public.get_gathering_place_assessment_status(
  p_public_slug TEXT DEFAULT '2027-skills-assessment'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
SET search_path = public, pg_temp
AS $$
DECLARE
  v_assessment public.gathering_place_assessments%ROWTYPE;
BEGIN
  SELECT * INTO v_assessment
  FROM public.gathering_place_assessments
  WHERE public_slug = NULLIF(btrim(COALESCE(p_public_slug, '')), '')
  ORDER BY assessment_year DESC, updated_at DESC
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'verified', FALSE,
      'status', 'closed',
      'reason', 'The survey lifecycle could not be verified.'
    );
  END IF;

  RETURN jsonb_build_object(
    'verified', TRUE,
    'assessmentId', v_assessment.id,
    'title', v_assessment.title,
    'description', v_assessment.description,
    'assessmentYear', v_assessment.assessment_year,
    'publicSlug', v_assessment.public_slug,
    'status', v_assessment.status,
    'updatedAt', v_assessment.updated_at,
    'closedAt', v_assessment.closed_at
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.get_gathering_place_assessment_status(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_gathering_place_assessment_status(TEXT) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.update_gathering_place_assessment_status(
  p_assessment_id UUID,
  p_status TEXT,
  p_reason TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_caller_id UUID := auth.uid();
  v_now TIMESTAMPTZ := timezone('utc', now());
  v_before TEXT;
  v_assessment public.gathering_place_assessments%ROWTYPE;
  v_reason TEXT := NULLIF(btrim(COALESCE(p_reason, '')), '');
BEGIN
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;
  IF NOT public.is_gathering_place_authorized(v_caller_id) THEN
    RAISE EXCEPTION 'Unauthorized: This action requires an authorized Gathering Place leader.';
  END IF;
  IF p_status NOT IN ('draft', 'active', 'closed', 'archived') THEN
    RAISE EXCEPTION 'Invalid assessment status.';
  END IF;

  SELECT * INTO v_assessment
  FROM public.gathering_place_assessments
  WHERE id = p_assessment_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Assessment not found.';
  END IF;

  v_before := v_assessment.status;

  UPDATE public.gathering_place_assessments
  SET status = p_status,
      updated_at = v_now,
      closed_at = CASE WHEN p_status = 'closed' THEN v_now
                        WHEN v_before = 'closed' AND p_status = 'active' THEN NULL
                        ELSE closed_at END,
      closed_by = CASE WHEN p_status = 'closed' THEN v_caller_id ELSE closed_by END,
      reopened_by = CASE WHEN v_before = 'closed' AND p_status = 'active' THEN v_caller_id ELSE reopened_by END,
      reopened_at = CASE WHEN v_before = 'closed' AND p_status = 'active' THEN v_now ELSE reopened_at END,
      lifecycle_reason = COALESCE(v_reason, lifecycle_reason)
  WHERE id = p_assessment_id;

  INSERT INTO public.audit_logs (
    actor_id, action, target_record_id, target_table, outcome, metadata
  ) VALUES (
    v_caller_id,
    CASE WHEN p_status = 'closed' THEN 'GATHERING_PLACE_SURVEY_CLOSED'
         WHEN v_before = 'closed' AND p_status = 'active' THEN 'GATHERING_PLACE_SURVEY_REOPENED'
         ELSE 'GATHERING_PLACE_SURVEY_STATUS_CHANGED' END,
    p_assessment_id::text,
    'gathering_place_assessments',
    'success',
    jsonb_build_object('previous_status', v_before, 'new_status', p_status, 'reason', v_reason)
  );

  RETURN jsonb_build_object(
    'success', TRUE,
    'status', p_status,
    'previousStatus', v_before,
    'updatedAt', v_now
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.update_gathering_place_assessment_status(UUID, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.update_gathering_place_assessment_status(UUID, TEXT, TEXT) TO authenticated;

-- -----------------------------------------------------------------------------
-- 2. Duplicate approval requests and persistent notifications
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.participant_duplicate_approval_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  duplicate_case_id UUID NOT NULL REFERENCES public.participant_duplicate_cases(id) ON DELETE CASCADE,
  request_type TEXT NOT NULL CHECK (request_type IN ('unit_clerk', 'stake_escalation', 'cross_unit')),
  unit_id UUID REFERENCES public.stake_units(id) ON DELETE SET NULL,
  requested_by UUID NOT NULL REFERENCES public.user_profiles(id) ON DELETE RESTRICT,
  requested_by_role TEXT NOT NULL,
  reason TEXT NOT NULL CHECK (char_length(btrim(reason)) >= 5),
  participant_refs JSONB NOT NULL DEFAULT '[]'::jsonb,
  merge_payload JSONB,
  evidence JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled', 'completed')),
  reviewed_by UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  rejection_reason TEXT,
  merge_event_id UUID REFERENCES public.participant_merge_events(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now())
);

CREATE INDEX IF NOT EXISTS idx_duplicate_approval_status ON public.participant_duplicate_approval_requests(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_duplicate_approval_unit ON public.participant_duplicate_approval_requests(unit_id, status);
CREATE INDEX IF NOT EXISTS idx_duplicate_approval_case ON public.participant_duplicate_approval_requests(duplicate_case_id, status);
CREATE UNIQUE INDEX IF NOT EXISTS uq_pending_duplicate_approval_request
  ON public.participant_duplicate_approval_requests(duplicate_case_id, requested_by)
  WHERE status = 'pending';

CREATE TABLE IF NOT EXISTS public.user_notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  recipient_user_id UUID NOT NULL REFERENCES public.user_profiles(id) ON DELETE CASCADE,
  notification_type TEXT NOT NULL,
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  entity_type TEXT,
  entity_id UUID,
  is_read BOOLEAN NOT NULL DEFAULT FALSE,
  read_at TIMESTAMPTZ,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now())
);

CREATE INDEX IF NOT EXISTS idx_user_notifications_recipient ON public.user_notifications(recipient_user_id, is_read, created_at DESC);

ALTER TABLE public.participant_duplicate_approval_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.participant_duplicate_approval_requests FORCE ROW LEVEL SECURITY;
ALTER TABLE public.user_notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_notifications FORCE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.participant_duplicate_approval_requests FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.participant_duplicate_approval_requests TO authenticated;

REVOKE ALL ON TABLE public.user_notifications FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.user_notifications TO authenticated;

DROP POLICY IF EXISTS policy_duplicate_approval_select ON public.participant_duplicate_approval_requests;
CREATE POLICY policy_duplicate_approval_select ON public.participant_duplicate_approval_requests
FOR SELECT TO authenticated
USING (
  requested_by = auth.uid()
  OR reviewed_by = auth.uid()
  OR public.is_stake_wide_leader(auth.uid())
  OR (
    unit_id IS NOT NULL
    AND EXISTS (
      SELECT 1
      FROM public.user_roles ur
      JOIN public.user_unit_assignments uua ON uua.user_id = ur.user_id
      WHERE ur.user_id = auth.uid()
        AND ur.role_name IN ('bishop', 'branch_president')
        AND uua.unit_id = participant_duplicate_approval_requests.unit_id
        AND uua.assigned_role = ur.role_name
    )
  )
);

DROP POLICY IF EXISTS policy_duplicate_approval_no_direct_write ON public.participant_duplicate_approval_requests;
CREATE POLICY policy_duplicate_approval_no_direct_write ON public.participant_duplicate_approval_requests
FOR ALL TO authenticated
USING (FALSE)
WITH CHECK (FALSE);

DROP POLICY IF EXISTS policy_user_notifications_own ON public.user_notifications;
CREATE POLICY policy_user_notifications_own ON public.user_notifications
FOR SELECT TO authenticated
USING (recipient_user_id = auth.uid());

DROP POLICY IF EXISTS policy_user_notifications_no_direct_write ON public.user_notifications;
CREATE POLICY policy_user_notifications_no_direct_write ON public.user_notifications
FOR ALL TO authenticated
USING (FALSE)
WITH CHECK (FALSE);

-- -----------------------------------------------------------------------------
-- 3. Expand existing merge authority for Bishops and Branch Presidents
-- -----------------------------------------------------------------------------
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
    JOIN public.user_roles ur ON ur.user_id = up.id
    WHERE up.id = p_user_id
      AND up.account_status = 'active'
      AND (
        ur.role_name IN ('system_admin', 'stake_presidency')
        OR (
          ur.role_name IN ('bishop', 'branch_president')
          AND EXISTS (
            SELECT 1 FROM public.user_unit_assignments uua
            WHERE uua.user_id = p_user_id
              AND uua.assigned_role = ur.role_name
              AND uua.unit_id IS NOT NULL
          )
        )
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

-- -----------------------------------------------------------------------------
-- 4. Approval request creation and routing
-- -----------------------------------------------------------------------------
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
  v_caller_role TEXT;
  v_case public.participant_duplicate_cases%ROWTYPE;
  v_unit_id UUID;
  v_request_type TEXT;
  v_request_id UUID;
  v_clean_reason TEXT := NULLIF(btrim(COALESCE(p_reason, '')), '');
  v_recipient RECORD;
BEGIN
  IF v_caller IS NULL THEN RAISE EXCEPTION 'Authentication required.'; END IF;
  IF v_clean_reason IS NULL OR char_length(v_clean_reason) < 5 THEN
    RAISE EXCEPTION 'A reason of at least 5 characters is required.';
  END IF;

  SELECT * INTO v_case
  FROM public.participant_duplicate_cases
  WHERE id = p_duplicate_case_id
  FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Duplicate case not found.'; END IF;
  IF v_case.status IN ('merged', 'dismissed', 'reversed') THEN
    RAISE EXCEPTION 'This duplicate case is not eligible for approval.';
  END IF;

  SELECT role_name INTO v_caller_role
  FROM public.user_roles
  WHERE user_id = v_caller
  ORDER BY CASE role_name
    WHEN 'ward_clerk' THEN 1
    WHEN 'branch_clerk' THEN 2
    WHEN 'ysa_leader' THEN 3
    WHEN 'stake_clerk' THEN 4
    WHEN 'system_admin' THEN 5
    WHEN 'stake_presidency' THEN 6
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

    IF v_unit_id IS NULL OR NOT (v_unit_id = ANY(v_case.unit_ids)) THEN
      RAISE EXCEPTION 'Permission denied: This request falls outside your assigned unit scope.';
    END IF;
    IF COALESCE(array_length(v_case.unit_ids, 1), 0) > 1 THEN
      v_request_type := 'cross_unit';
      v_unit_id := NULL;
    ELSE
      v_request_type := 'unit_clerk';
    END IF;
  ELSIF v_caller_role IN ('ysa_leader', 'stake_clerk') THEN
    v_request_type := 'stake_escalation';
  ELSE
    RAISE EXCEPTION 'Only clerks and authorized escalation roles may submit approval requests.';
  END IF;

  INSERT INTO public.participant_duplicate_approval_requests (
    duplicate_case_id, request_type, unit_id, requested_by, requested_by_role,
    reason, participant_refs, merge_payload, evidence
  ) VALUES (
    p_duplicate_case_id, v_request_type, v_unit_id, v_caller, v_caller_role,
    v_clean_reason, v_case.participant_refs, p_merge_payload,
    COALESCE(p_evidence, '{}'::jsonb)
  )
  RETURNING id INTO v_request_id;

  IF v_request_type = 'unit_clerk' THEN
    FOR v_recipient IN
      SELECT DISTINCT ur.user_id
      FROM public.user_roles ur
      JOIN public.user_unit_assignments uua ON uua.user_id = ur.user_id
      JOIN public.user_profiles up ON up.id = ur.user_id
      WHERE ur.role_name IN (
        CASE WHEN v_caller_role = 'ward_clerk' THEN 'bishop' ELSE 'branch_president' END
      )
        AND uua.unit_id = v_unit_id
        AND uua.assigned_role = ur.role_name
        AND up.account_status = 'active'
    LOOP
      INSERT INTO public.user_notifications (
        recipient_user_id, notification_type, title, message, entity_type, entity_id, metadata
      ) VALUES (
        v_recipient.user_id,
        'duplicate_approval_requested',
        'Duplicate reconciliation approval required',
        'A clerk submitted a duplicate reconciliation request for review in your unit.',
        'participant_duplicate_approval_request',
        v_request_id,
        jsonb_build_object('unit_id', v_unit_id, 'duplicate_case_id', p_duplicate_case_id)
      );
    END LOOP;
  ELSE
    FOR v_recipient IN
      SELECT DISTINCT ur.user_id
      FROM public.user_roles ur
      JOIN public.user_profiles up ON up.id = ur.user_id
      WHERE ur.role_name IN ('stake_presidency', 'system_admin')
        AND up.account_status = 'active'
    LOOP
      INSERT INTO public.user_notifications (
        recipient_user_id, notification_type, title, message, entity_type, entity_id, metadata
      ) VALUES (
        v_recipient.user_id,
        'duplicate_approval_requested',
        'Stake-level duplicate reconciliation approval required',
        'A duplicate reconciliation request requires Stake Presidency or System Administrator review.',
        'participant_duplicate_approval_request',
        v_request_id,
        jsonb_build_object('request_type', v_request_type, 'duplicate_case_id', p_duplicate_case_id)
      );
    END LOOP;
  END IF;

  INSERT INTO public.audit_logs (
    actor_id, action, target_record_id, target_table, outcome, metadata
  ) VALUES (
    v_caller,
    'DUPLICATE_APPROVAL_REQUEST_CREATED',
    v_request_id::text,
    'participant_duplicate_approval_requests',
    'success',
    jsonb_build_object('duplicate_case_id', p_duplicate_case_id, 'request_type', v_request_type, 'unit_id', v_unit_id)
  );

  UPDATE public.participant_duplicate_cases
  SET status = 'under_review', updated_at = timezone('utc', now())
  WHERE id = p_duplicate_case_id;

  RETURN jsonb_build_object('success', TRUE, 'requestId', v_request_id, 'status', 'pending');
END;
$$;

REVOKE EXECUTE ON FUNCTION public.rpc_create_duplicate_approval_request(UUID, TEXT, JSONB, JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_create_duplicate_approval_request(UUID, TEXT, JSONB, JSONB) TO authenticated;

-- -----------------------------------------------------------------------------
-- 5. Pending request list, notifications, and review RPC
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_list_duplicate_approval_requests()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
SET search_path = public, pg_temp
AS $$
DECLARE
  v_caller UUID := auth.uid();
  v_result JSONB;
BEGIN
  IF v_caller IS NULL THEN RAISE EXCEPTION 'Authentication required.'; END IF;

  IF public.is_stake_wide_leader(v_caller) THEN
    SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY r.created_at DESC), '[]'::jsonb)
    INTO v_result
    FROM public.participant_duplicate_approval_requests r
    WHERE r.request_type IN ('stake_escalation', 'cross_unit');
  ELSE
    SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY r.created_at DESC), '[]'::jsonb)
    INTO v_result
    FROM public.participant_duplicate_approval_requests r
    WHERE r.requested_by = v_caller
       OR (
         r.unit_id IS NOT NULL
         AND EXISTS (
           SELECT 1
           FROM public.user_roles ur
           JOIN public.user_unit_assignments uua ON uua.user_id = ur.user_id
           WHERE ur.user_id = v_caller
             AND ur.role_name IN ('bishop', 'branch_president')
             AND uua.unit_id = r.unit_id
             AND uua.assigned_role = ur.role_name
         )
       );
  END IF;

  RETURN v_result;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.rpc_list_duplicate_approval_requests() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_list_duplicate_approval_requests() TO authenticated;

CREATE OR REPLACE FUNCTION public.rpc_list_user_notifications()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
SET search_path = public, pg_temp
AS $$
DECLARE
  v_caller UUID := auth.uid();
BEGIN
  IF v_caller IS NULL THEN RAISE EXCEPTION 'Authentication required.'; END IF;
  RETURN (
    SELECT COALESCE(jsonb_agg(to_jsonb(n) ORDER BY n.created_at DESC), '[]'::jsonb)
    FROM public.user_notifications n
    WHERE n.recipient_user_id = v_caller
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.rpc_list_user_notifications() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_list_user_notifications() TO authenticated;

CREATE OR REPLACE FUNCTION public.rpc_mark_notification_read(p_notification_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_caller UUID := auth.uid();
  v_count INT;
BEGIN
  IF v_caller IS NULL THEN RAISE EXCEPTION 'Authentication required.'; END IF;
  UPDATE public.user_notifications
  SET is_read = TRUE, read_at = COALESCE(read_at, timezone('utc', now()))
  WHERE id = p_notification_id AND recipient_user_id = v_caller;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  IF v_count = 0 THEN RAISE EXCEPTION 'Notification not found or not owned by this account.'; END IF;
  RETURN jsonb_build_object('success', TRUE);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.rpc_mark_notification_read(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_mark_notification_read(UUID) TO authenticated;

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
  v_request public.participant_duplicate_approval_requests%ROWTYPE;
  v_case public.participant_duplicate_cases%ROWTYPE;
  v_role TEXT;
  v_now TIMESTAMPTZ := timezone('utc', now());
  v_rejection TEXT := NULLIF(btrim(COALESCE(p_rejection_reason, '')), '');
  v_payload JSONB;
  v_first_ref JSONB;
  v_duplicate_refs JSONB;
  v_field_selections JSONB;
  v_member public.members%ROWTYPE;
  v_merge_result JSONB;
  v_recipient RECORD;
BEGIN
  IF v_caller IS NULL THEN RAISE EXCEPTION 'Authentication required.'; END IF;
  IF p_decision NOT IN ('approved', 'rejected') THEN RAISE EXCEPTION 'Invalid decision.'; END IF;

  SELECT * INTO v_request
  FROM public.participant_duplicate_approval_requests
  WHERE id = p_request_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Approval request not found.'; END IF;
  IF v_request.status <> 'pending' THEN RAISE EXCEPTION 'This approval request is not pending.'; END IF;
  IF v_request.requested_by = v_caller THEN RAISE EXCEPTION 'A requester cannot approve or reject their own request.'; END IF;

  SELECT role_name INTO v_role
  FROM public.user_roles
  WHERE user_id = v_caller
  ORDER BY CASE role_name
    WHEN 'system_admin' THEN 1
    WHEN 'stake_presidency' THEN 2
    WHEN 'bishop' THEN 3
    WHEN 'branch_president' THEN 4
    ELSE 99
  END
  LIMIT 1;

  IF v_role IS NULL THEN RAISE EXCEPTION 'Permission denied.'; END IF;

  IF v_role IN ('bishop', 'branch_president') THEN
    IF v_request.request_type <> 'unit_clerk' OR v_request.unit_id IS NULL THEN
      RAISE EXCEPTION 'Permission denied: Unit leaders cannot review stake-level requests.';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM public.user_unit_assignments uua
      WHERE uua.user_id = v_caller
        AND uua.unit_id = v_request.unit_id
        AND uua.assigned_role = v_role
    ) THEN
      RAISE EXCEPTION 'Permission denied: Request falls outside your assigned unit.';
    END IF;
  ELSIF v_role IN ('system_admin', 'stake_presidency') THEN
    IF v_request.request_type NOT IN ('stake_escalation', 'cross_unit') THEN
      RAISE EXCEPTION 'Permission denied: Ordinary unit-clerk requests are reviewed by the responsible unit leader.';
    END IF;
  ELSE
    RAISE EXCEPTION 'Permission denied.';
  END IF;

  IF p_decision = 'rejected' THEN
    IF v_rejection IS NULL OR char_length(v_rejection) < 5 THEN
      RAISE EXCEPTION 'A rejection reason of at least 5 characters is required.';
    END IF;

    UPDATE public.participant_duplicate_approval_requests
    SET status = 'rejected', reviewed_by = v_caller, reviewed_at = v_now,
        rejection_reason = v_rejection, updated_at = v_now
    WHERE id = p_request_id;

    INSERT INTO public.user_notifications (
      recipient_user_id, notification_type, title, message, entity_type, entity_id, metadata
    ) VALUES (
      v_request.requested_by,
      'duplicate_approval_rejected',
      'Duplicate reconciliation request rejected',
      'The responsible approver rejected your duplicate reconciliation request.',
      'participant_duplicate_approval_request',
      p_request_id,
      jsonb_build_object('rejection_reason', v_rejection)
    );

    INSERT INTO public.audit_logs (
      actor_id, action, target_record_id, target_table, outcome, metadata
    ) VALUES (
      v_caller, 'DUPLICATE_APPROVAL_REJECTED', p_request_id::text,
      'participant_duplicate_approval_requests', 'success',
      jsonb_build_object('duplicate_case_id', v_request.duplicate_case_id, 'reason', v_rejection)
    );

    RETURN jsonb_build_object('success', TRUE, 'status', 'rejected');
  END IF;

  SELECT * INTO v_case
  FROM public.participant_duplicate_cases
  WHERE id = v_request.duplicate_case_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Duplicate case not found.'; END IF;
  IF v_case.status = 'merged' THEN RAISE EXCEPTION 'This duplicate case has already been reconciled.'; END IF;

  v_payload := COALESCE(p_merge_payload, v_request.merge_payload);
  IF v_payload IS NULL OR v_payload->'survivingRef' IS NULL OR v_payload->'duplicateRefs' IS NULL
     OR jsonb_array_length(COALESCE(v_payload->'duplicateRefs', '[]'::jsonb)) < 1 THEN
    v_first_ref := CASE WHEN jsonb_array_length(v_case.participant_refs) > 0
                        THEN v_case.participant_refs->0 ELSE NULL END;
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
  SET status = 'approved', reviewed_by = v_caller, reviewed_at = v_now,
      merge_event_id = NULLIF(v_merge_result->>'mergeEventId', '')::UUID,
      updated_at = v_now
  WHERE id = p_request_id;

  INSERT INTO public.user_notifications (
    recipient_user_id, notification_type, title, message, entity_type, entity_id, metadata
  ) VALUES (
    v_request.requested_by,
    'duplicate_approval_completed',
    'Duplicate reconciliation approved',
    'Your duplicate reconciliation request was approved and completed.',
    'participant_duplicate_approval_request',
    p_request_id,
    jsonb_build_object('merge_event_id', v_merge_result->>'mergeEventId')
  );

  INSERT INTO public.audit_logs (
    actor_id, action, target_record_id, target_table, outcome, metadata
  ) VALUES (
    v_caller, 'DUPLICATE_APPROVAL_APPROVED', p_request_id::text,
    'participant_duplicate_approval_requests', 'success',
    jsonb_build_object('duplicate_case_id', v_request.duplicate_case_id, 'merge_event_id', v_merge_result->>'mergeEventId')
  );

  RETURN jsonb_build_object(
    'success', TRUE,
    'status', 'approved',
    'mergeResult', v_merge_result
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.rpc_review_duplicate_approval_request(UUID, TEXT, TEXT, JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_review_duplicate_approval_request(UUID, TEXT, TEXT, JSONB) TO authenticated;

COMMIT;
