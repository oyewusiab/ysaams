-- ============================================================================
-- YSA AMS — Comprehensive PostgreSQL Verification Suite for Migrations 21 & 22
-- Executes against local ephemeral PostgreSQL with real roles, JWT claims,
-- RLS policies, immutability triggers, and SECURITY DEFINER RPCs.
-- NEVER execute against production Supabase.
-- ============================================================================

\set ON_ERROR_STOP on

BEGIN;

DO $$
DECLARE
    v_unit_a UUID;
    v_unit_b UUID;
    v_admin_id UUID := 'a0000000-0000-4000-8000-000000000001';
    v_pres_id UUID := 'a0000000-0000-4000-8000-000000000002';
    v_counselor_id UUID := 'a0000000-0000-4000-8000-000000000003';
    v_ysa_id UUID := 'a0000000-0000-4000-8000-000000000004';
    v_clerk_id UUID := 'a0000000-0000-4000-8000-000000000005';
    v_bishop_id UUID := 'a0000000-0000-4000-8000-000000000006';

    v_act_id UUID;
    v_sess_1 UUID;
    v_sess_2 UUID;
    v_sess_3 UUID;
    v_sess_4 UUID;
    v_sess_5 UUID;

    v_mem_a UUID := 'b0000000-0000-4000-8000-000000000001';
    v_mem_b UUID := 'b0000000-0000-4000-8000-000000000002';
    v_mem_other_b UUID := 'b0000000-0000-4000-8000-000000000003';
    v_vis_c UUID := 'c0000000-0000-4000-8000-000000000001';

    v_report_v1 UUID;
    v_edit_res JSONB;
    v_report_v2 UUID;
    v_chain_res JSONB;
    v_case_res JSONB;
    v_preview_res JSONB;
    v_merge_res JSONB;
    v_merge_event_id UUID;
    v_reverse_res JSONB;
    v_analytics_res JSONB;
    v_count INT;
    v_status TEXT;
    v_raised BOOLEAN;
    v_add_classes TEXT[];
    v_mem_num TEXT;
    v_is_merged BOOLEAN;
    v_att_c1 UUID;
BEGIN
    -- ------------------------------------------------------------------------
    -- 1. SEED ISOLATED UNITS, AUTH USERS, ROLES, ACTIVITY, SESSIONS, MEMBERS
    -- ------------------------------------------------------------------------
    SELECT id INTO v_unit_a FROM public.stake_units WHERE is_active = TRUE ORDER BY unit_name ASC LIMIT 1;
    SELECT id INTO v_unit_b FROM public.stake_units WHERE is_active = TRUE AND id <> v_unit_a ORDER BY unit_name ASC LIMIT 1;

    IF v_unit_a IS NULL THEN
        INSERT INTO public.stake_units (unit_name, unit_type, is_active)
        VALUES ('Test Obantoko Ward', 'ward', TRUE)
        RETURNING id INTO v_unit_a;
    END IF;
    IF v_unit_b IS NULL THEN
        INSERT INTO public.stake_units (unit_name, unit_type, is_active)
        VALUES ('Test Camp Ward', 'ward', TRUE)
        RETURNING id INTO v_unit_b;
    END IF;

    INSERT INTO auth.users (id, email)
    VALUES
        (v_admin_id, 'admin@test.ysa'),
        (v_pres_id, 'pres@test.ysa'),
        (v_counselor_id, 'counselor@test.ysa'),
        (v_ysa_id, 'ysa@test.ysa'),
        (v_clerk_id, 'clerk@test.ysa'),
        (v_bishop_id, 'bishop@test.ysa')
    ON CONFLICT (id) DO NOTHING;

    INSERT INTO public.user_profiles (id, full_name, email, account_status)
    VALUES
        (v_admin_id, 'System Admin', 'admin@test.ysa', 'active'),
        (v_pres_id, 'Stake President', 'pres@test.ysa', 'active'),
        (v_counselor_id, 'First Counselor', 'counselor@test.ysa', 'active'),
        (v_ysa_id, 'Obantoko YSA Leader', 'ysa@test.ysa', 'active'),
        (v_clerk_id, 'Stake Clerk', 'clerk@test.ysa', 'active'),
        (v_bishop_id, 'Obantoko Bishop', 'bishop@test.ysa', 'active')
    ON CONFLICT (id) DO UPDATE SET account_status = 'active';

    INSERT INTO public.user_roles (user_id, role_name, is_stake_president, is_stake_wide_authorized, can_merge_duplicate_participants)
    VALUES
        (v_admin_id, 'system_admin', FALSE, FALSE, FALSE),
        (v_pres_id, 'stake_presidency', TRUE, FALSE, FALSE),
        (v_counselor_id, 'stake_presidency', FALSE, FALSE, FALSE),
        (v_ysa_id, 'ysa_leader', FALSE, FALSE, FALSE),
        (v_clerk_id, 'stake_clerk', FALSE, FALSE, FALSE),
        (v_bishop_id, 'bishop', FALSE, FALSE, FALSE)
    ON CONFLICT (user_id, role_name) DO UPDATE
    SET is_stake_president = EXCLUDED.is_stake_president,
        is_stake_wide_authorized = EXCLUDED.is_stake_wide_authorized,
        can_merge_duplicate_participants = FALSE;

    INSERT INTO public.user_unit_assignments (user_id, unit_id, assigned_role)
    VALUES
        (v_ysa_id, v_unit_a, 'ysa_leader'),
        (v_bishop_id, v_unit_a, 'bishop')
    ON CONFLICT (user_id, unit_id, assigned_role) DO NOTHING;

    INSERT INTO public.activities (title, category, class_options, created_by)
    VALUES ('Verification Skill Cohort', 'skill_acquisition', ARRAY['Tailoring', 'Barbing'], v_admin_id)
    RETURNING id INTO v_act_id;

    INSERT INTO public.activity_sessions (activity_id, session_title, session_date, start_time, scheduled_end_time, status, class_options, initiated_by)
    VALUES
        (v_act_id, 'GP Verify S1', '2026-11-05', '17:00', '19:00', 'closed', ARRAY['Tailoring', 'Barbing'], v_admin_id)
    RETURNING id INTO v_sess_1;

    INSERT INTO public.activity_sessions (activity_id, session_title, session_date, start_time, scheduled_end_time, status, class_options, initiated_by)
    VALUES
        (v_act_id, 'GP Verify S2', '2026-11-12', '17:00', '19:00', 'closed', ARRAY['Tailoring', 'Barbing'], v_admin_id)
    RETURNING id INTO v_sess_2;

    INSERT INTO public.activity_sessions (activity_id, session_title, session_date, start_time, scheduled_end_time, status, class_options, initiated_by)
    VALUES
        (v_act_id, 'GP Verify S3', '2026-11-19', '17:00', '19:00', 'closed', ARRAY['Tailoring', 'Barbing'], v_admin_id)
    RETURNING id INTO v_sess_3;

    INSERT INTO public.activity_sessions (activity_id, session_title, session_date, start_time, scheduled_end_time, status, class_options, initiated_by)
    VALUES
        (v_act_id, 'GP Verify S4 Void Test', '2026-11-26', '17:00', '19:00', 'closed', ARRAY['Tailoring', 'Barbing'], v_admin_id)
    RETURNING id INTO v_sess_4;

    INSERT INTO public.activity_sessions (activity_id, session_title, session_date, start_time, scheduled_end_time, status, class_options, initiated_by)
    VALUES
        (v_act_id, 'GP Verify S5 Post-Merge', '2026-12-03', '17:00', '19:00', 'closed', ARRAY['Tailoring', 'Barbing'], v_admin_id)
    RETURNING id INTO v_sess_5;

    INSERT INTO public.members (id, full_name, home_unit_id, is_active, membership_classification, member_number)
    VALUES
        (v_mem_a, 'Damilare Adebayo', v_unit_a, TRUE, 'member', NULL),
        (v_mem_b, 'Adebayo Damilare Ayo', v_unit_b, TRUE, 'visitor', 'MEM-DUP-999'),
        (v_mem_other_b, 'Chinedu Okafor', v_unit_b, TRUE, 'member', NULL)
    ON CONFLICT (id) DO NOTHING;

    INSERT INTO public.attendance_records (session_id, member_id, recorded_unit_id, selected_class, is_voided)
    VALUES
        (v_sess_1, v_mem_a, v_unit_a, 'Tailoring', FALSE),
        (v_sess_1, v_mem_b, v_unit_b, 'Barbing', FALSE),
        (v_sess_2, v_mem_b, v_unit_b, 'Barbing', FALSE),
        (v_sess_4, v_mem_b, v_unit_b, 'Barbing', TRUE);

    INSERT INTO public.session_visitors (id, session_id, full_name, is_church_member, inviting_unit_id, selected_class, is_voided)
    VALUES
        (v_vis_c, v_sess_3, 'Damilare Ayo', FALSE, v_unit_a, 'Tailoring', FALSE);

    -- ------------------------------------------------------------------------
    -- 2. MIGRATION 21 TESTS: COUNSELOR VS STAKE PRESIDENT APPROVAL & REPORT LIFECYCLE
    -- ------------------------------------------------------------------------
    -- Counselor generates report -> starts in generated_pending_approval
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_counselor_id::text, 'role', 'authenticated')::text, true);
    v_report_v1 := public.rpc_create_gathering_place_monthly_report(
        'November 2026 Gathering Place Verification Report',
        2026,
        11,
        'November',
        4,
        4,
        1,
        jsonb_build_object('year', 2026, 'month', 11),
        jsonb_build_object('userId', v_counselor_id, 'fullName', 'First Counselor', 'role', 'stake_presidency'),
        jsonb_build_object('totalParticipants', 1, 'totalVisits', 1),
        ARRAY[v_unit_a, v_unit_b],
        jsonb_build_array(
            jsonb_build_object(
                'serial_number', 1,
                'member_id', v_mem_a,
                'attendee_name', 'Damilare Adebayo',
                'unit_id', v_unit_a,
                'unit_name', 'Obantoko Ward',
                'class_group_display', 'Tailoring',
                'total_visits', 1,
                'attended_session_ids', ARRAY[v_sess_1]
            )
        ),
        NULL,
        NULL,
        NULL
    );

    SELECT status INTO v_status FROM public.gathering_place_monthly_reports WHERE id = v_report_v1;
    IF v_status <> 'generated_pending_approval' THEN
        RAISE EXCEPTION 'TEST FAIL 21.1: Counselor generated report should be pending approval, got %', v_status;
    END IF;

    -- Counselor MUST NOT be able to approve reports even though they have report management privileges
    v_raised := FALSE;
    BEGIN
        PERFORM public.rpc_review_gathering_place_monthly_report(v_report_v1, 'approve', 'Counselor attempt');
    EXCEPTION WHEN OTHERS THEN
        v_raised := TRUE;
    END;
    IF NOT v_raised THEN
        RAISE EXCEPTION 'TEST FAIL 21.2: Stake Presidency Counselor was erroneously allowed to approve a report!';
    END IF;

    -- Forged attendance total without backing record MUST FAIL
    v_raised := FALSE;
    BEGIN
        PERFORM public.rpc_edit_gathering_place_monthly_report(
            v_report_v1,
            'Tampered Report',
            2026,
            11,
            'November',
            4,
            4,
            1,
            jsonb_build_object('year', 2026, 'month', 11),
            jsonb_build_object('userId', v_counselor_id, 'fullName', 'First Counselor', 'role', 'stake_presidency'),
            jsonb_build_object('totalParticipants', 1, 'totalVisits', 2),
            ARRAY[v_unit_a, v_unit_b],
            jsonb_build_array(
                jsonb_build_object(
                    'serial_number', 1,
                    'member_id', v_mem_a,
                    'attendee_name', 'Damilare Adebayo',
                    'unit_id', v_unit_a,
                    'unit_name', 'Obantoko Ward',
                    'class_group_display', 'Tailoring',
                    'total_visits', 2,
                    'attended_session_ids', ARRAY[v_sess_1]
                )
            ),
            'Forged visit count check',
            NULL
        );
    EXCEPTION WHEN OTHERS THEN
        v_raised := TRUE;
    END;
    IF NOT v_raised THEN
        RAISE EXCEPTION 'TEST FAIL 21.3: System allowed manual visit total alteration without matching authoritative attendance records!';
    END IF;

    -- Stake President approves report v1
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_pres_id::text, 'role', 'authenticated')::text, true);
    PERFORM public.rpc_review_gathering_place_monthly_report(v_report_v1, 'approve', 'Stake President verified');

    -- Counselor revises APPROVED v1 -> v1 stays approved & untouched; v2 created pending approval with parent_report_id
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_counselor_id::text, 'role', 'authenticated')::text, true);
    v_edit_res := public.rpc_edit_gathering_place_monthly_report(
        v_report_v1,
        'November 2026 Revised Monthly Report',
        2026,
        11,
        'November',
        4,
        4,
        1,
        jsonb_build_object('year', 2026, 'month', 11),
        jsonb_build_object('userId', v_counselor_id, 'fullName', 'First Counselor', 'role', 'stake_presidency'),
        jsonb_build_object('totalParticipants', 1, 'totalVisits', 1),
        ARRAY[v_unit_a, v_unit_b],
        jsonb_build_array(
            jsonb_build_object(
                'serial_number', 1,
                'member_id', v_mem_a,
                'attendee_name', 'Damilare Adebayo',
                'unit_id', v_unit_a,
                'unit_name', 'Obantoko Ward',
                'class_group_display', 'Tailoring',
                'total_visits', 1,
                'attended_session_ids', ARRAY[v_sess_1]
            )
        ),
        'Include revised report title before re-approval',
        NULL
    );

    v_report_v2 := (v_edit_res->>'reportId')::UUID;
    IF (v_edit_res->>'mode') <> 'new_version' OR (v_edit_res->>'parentReportId')::UUID <> v_report_v1 OR (v_edit_res->>'status') <> 'generated_pending_approval' THEN
        RAISE EXCEPTION 'TEST FAIL 21.4: Revising approved report did not create pending new_version linked to parent: %', v_edit_res;
    END IF;

    SELECT status INTO v_status FROM public.gathering_place_monthly_reports WHERE id = v_report_v1;
    IF v_status <> 'approved' THEN
        RAISE EXCEPTION 'TEST FAIL 21.5: Parent approved report v1 was mutated instead of remaining approved!';
    END IF;

    -- YSA Leader cannot edit, archive, or withdraw reports
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_ysa_id::text, 'role', 'authenticated')::text, true);
    v_raised := FALSE;
    BEGIN
        PERFORM public.rpc_archive_gathering_place_monthly_report(v_report_v1, 'Unauthorized archive attempt');
    EXCEPTION WHEN OTHERS THEN
        v_raised := TRUE;
    END;
    IF NOT v_raised THEN
        RAISE EXCEPTION 'TEST FAIL 21.6: Non-manager ysa_leader was allowed to archive report!';
    END IF;

    -- Counselor archives then restores, withdraws with explicit confirmation, verifies RLS hides withdrawn from bishop & YSA
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_counselor_id::text, 'role', 'authenticated')::text, true);
    PERFORM public.rpc_archive_gathering_place_monthly_report(v_report_v2, 'Temporary archive check');
    PERFORM public.rpc_restore_gathering_place_monthly_report(v_report_v2, 'Restored for approval');

    -- Confirm withdrawal requires p_confirmed = TRUE
    v_raised := FALSE;
    BEGIN
        PERFORM public.rpc_withdraw_gathering_place_monthly_report(v_report_v2, 'Unconfirmed withdrawal', FALSE);
    EXCEPTION WHEN OTHERS THEN
        v_raised := TRUE;
    END;
    IF NOT v_raised THEN
        RAISE EXCEPTION 'TEST FAIL 21.7: Withdrawal succeeded without explicit confirmation!';
    END IF;

    PERFORM public.rpc_withdraw_gathering_place_monthly_report(v_report_v2, 'Withdrawn draft test', TRUE);

    -- Check RLS hiding withdrawn report from bishop / ysa_leader
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_bishop_id::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    SELECT count(*) INTO v_count FROM public.gathering_place_monthly_reports WHERE id = v_report_v2;
    RESET ROLE;
    IF v_count <> 0 THEN
        RAISE EXCEPTION 'TEST FAIL 21.8: Withdrawn report leaked via RLS to unit bishop!';
    END IF;

    -- Check Version Chain as counselor
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_counselor_id::text, 'role', 'authenticated')::text, true);
    v_chain_res := public.rpc_get_gathering_place_report_version_chain(v_report_v2);
    IF jsonb_array_length(v_chain_res->'versions') <> 2 THEN
        RAISE EXCEPTION 'TEST FAIL 21.9: Version chain expected 2 versions, got %', jsonb_array_length(v_chain_res->'versions');
    END IF;

    -- Restore v2 cleanly so approved v1 remains testable for duplicate flagging
    PERFORM public.rpc_restore_gathering_place_monthly_report(v_report_v2, 'Restored after RLS check');

    -- ------------------------------------------------------------------------
    -- 3. MIGRATION 22 TESTS: TABLE 3.6 PERMISSIONS, 3-WAY ATOMIC MERGE & REVERSAL
    -- ------------------------------------------------------------------------
    -- Bishop can flag within unit_a, CANNOT flag cross-unit, CANNOT execute merge
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_bishop_id::text, 'role', 'authenticated')::text, true);
    v_case_res := public.rpc_flag_duplicate_participant_case(
        'user_submitted',
        jsonb_build_array(
            jsonb_build_object('kind', 'member', 'memberId', v_mem_a),
            jsonb_build_object('kind', 'visitor', 'fullName', 'Damilare Ayo', 'unitId', v_unit_a, 'visitorRecordId', v_vis_c)
        ),
        NULL,
        NULL,
        '[]'::jsonb,
        'Bishop manually submitted within unit_a'
    );

    v_raised := FALSE;
    BEGIN
        PERFORM public.rpc_flag_duplicate_participant_case(
            'user_submitted',
            jsonb_build_array(
                jsonb_build_object('kind', 'member', 'memberId', v_mem_a),
                jsonb_build_object('kind', 'member', 'memberId', v_mem_other_b)
            ),
            NULL,
            NULL,
            '[]'::jsonb,
            'Bishop cross-unit attempt'
        );
    EXCEPTION WHEN OTHERS THEN
        v_raised := TRUE;
    END;
    IF NOT v_raised THEN
        RAISE EXCEPTION 'TEST FAIL 22.1: Bishop was permitted to flag a cross-unit duplicate outside assigned unit!';
    END IF;

    v_raised := FALSE;
    BEGIN
        PERFORM public.rpc_execute_participant_merge(
            jsonb_build_object('kind', 'member', 'memberId', v_mem_a),
            jsonb_build_array(jsonb_build_object('kind', 'visitor', 'fullName', 'Damilare Ayo', 'unitId', v_unit_a, 'visitorRecordId', v_vis_c)),
            jsonb_build_object('fullName', 'Damilare Adebayo', 'homeUnitId', v_unit_a, 'classification', 'member'),
            'Bishop unauthorized merge attempt',
            'user_submitted',
            NULL
        );
    EXCEPTION WHEN OTHERS THEN
        v_raised := TRUE;
    END;
    IF NOT v_raised THEN
        RAISE EXCEPTION 'TEST FAIL 22.2: View-only Bishop was permitted to execute a participant merge!';
    END IF;

    -- Non-delegated stake_clerk cannot merge until system_admin delegates explicitly
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_clerk_id::text, 'role', 'authenticated')::text, true);
    v_raised := FALSE;
    BEGIN
        PERFORM public.rpc_execute_participant_merge(
            jsonb_build_object('kind', 'member', 'memberId', v_mem_a),
            jsonb_build_array(jsonb_build_object('kind', 'member', 'memberId', v_mem_b)),
            jsonb_build_object('fullName', 'Damilare Adebayo', 'homeUnitId', v_unit_a, 'classification', 'member'),
            'Non-delegated clerk attempt',
            'user_submitted',
            NULL
        );
    EXCEPTION WHEN OTHERS THEN
        v_raised := TRUE;
    END;
    IF NOT v_raised THEN
        RAISE EXCEPTION 'TEST FAIL 22.3: Non-delegated Stake Clerk executed merge without explicit admin delegation!';
    END IF;

    -- Admin delegates Stake Clerk temporarily, verifies helper, then executes merge as Counselor / Stake Presidency
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin_id::text, 'role', 'authenticated')::text, true);
    PERFORM public.rpc_set_participant_merge_authorization(v_clerk_id, 'stake_clerk', TRUE);
    IF NOT public.can_merge_duplicate_participants(v_clerk_id) THEN
        RAISE EXCEPTION 'TEST FAIL 22.4: Stake Clerk explicit merge delegation helper did not update!';
    END IF;
    PERFORM public.rpc_set_participant_merge_authorization(v_clerk_id, 'stake_clerk', FALSE);

    -- Stake Presidency Counselor previews 3-way merge (Member A + Member B + Visitor C)
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_counselor_id::text, 'role', 'authenticated')::text, true);
    v_preview_res := public.rpc_preview_participant_merge(
        jsonb_build_object('kind', 'member', 'memberId', v_mem_a),
        jsonb_build_array(
            jsonb_build_object('kind', 'member', 'memberId', v_mem_b),
            jsonb_build_object('kind', 'visitor', 'fullName', 'Damilare Ayo', 'unitId', v_unit_a, 'visitorRecordId', v_vis_c)
        )
    );

    IF (v_preview_res->'summary'->>'projectedDistinctVisits')::INT <> 3
       OR (v_preview_res->'summary'->>'multiclassConsolidatedCount')::INT <> 1
    THEN
        RAISE EXCEPTION 'TEST FAIL 22.5: Merge preview expected 3 projected distinct visits and 1 multiclass consolidation, got %', v_preview_res->'summary';
    END IF;

    -- Execute Atomic 3-Way Merge transferring MEM-DUP-999 from Member B to Member A
    v_merge_res := public.rpc_execute_participant_merge(
        jsonb_build_object('kind', 'member', 'memberId', v_mem_a),
        jsonb_build_array(
            jsonb_build_object('kind', 'member', 'memberId', v_mem_b),
            jsonb_build_object('kind', 'visitor', 'fullName', 'Damilare Ayo', 'unitId', v_unit_a, 'visitorRecordId', v_vis_c)
        ),
        jsonb_build_object(
            'fullName', 'Damilare Ayo Adebayo',
            'preferredName', 'Dami',
            'homeUnitId', v_unit_a,
            'classification', 'member',
            'memberNumber', 'MEM-DUP-999'
        ),
        'Confirmed identical individual attending multiple units and skill classes',
        'system_suggested',
        (v_case_res->>'caseId')::UUID
    );

    v_merge_event_id := (v_merge_res->>'mergeEventId')::UUID;
    IF (v_merge_res->>'projectedDistinctVisits')::INT <> 3 THEN
        RAISE EXCEPTION 'TEST FAIL 22.6: Merge result projected visits mismatch: %', v_merge_res;
    END IF;

    -- Verify multi-class consolidation (Tailoring + additional Barbing) and transferred MEM-DUP-999
    SELECT additional_classes INTO v_add_classes
    FROM public.attendance_records
    WHERE session_id = v_sess_1 AND member_id = v_mem_a AND is_voided = FALSE;
    IF NOT ('Barbing' = ANY(v_add_classes)) THEN
        RAISE EXCEPTION 'TEST FAIL 22.7: Consolidated multi-class Barbing missing from surviving S1 record!';
    END IF;

    SELECT member_number INTO v_mem_num FROM public.members WHERE id = v_mem_a;
    IF v_mem_num <> 'MEM-DUP-999' THEN
        RAISE EXCEPTION 'TEST FAIL 22.8: Member number MEM-DUP-999 not transferred cleanly to survivor!';
    END IF;

    -- Duplicate member B MUST remain preserved historically (is_merged=TRUE, merged_into_member_id=A)
    SELECT is_merged INTO v_is_merged FROM public.members WHERE id = v_mem_b;
    IF NOT v_is_merged THEN
        RAISE EXCEPTION 'TEST FAIL 22.9: Merged member B was deleted or not flagged as is_merged=TRUE!';
    END IF;

    -- Concurrent re-merge of already-merged B MUST FAIL
    v_raised := FALSE;
    BEGIN
        PERFORM public.rpc_execute_participant_merge(
            jsonb_build_object('kind', 'member', 'memberId', v_mem_a),
            jsonb_build_array(jsonb_build_object('kind', 'member', 'memberId', v_mem_b)),
            jsonb_build_object('fullName', 'Damilare Adebayo', 'homeUnitId', v_unit_a, 'classification', 'member'),
            'Duplicate stale merge attempt',
            'user_submitted',
            NULL
        );
    EXCEPTION WHEN OTHERS THEN
        v_raised := TRUE;
    END;
    IF NOT v_raised THEN
        RAISE EXCEPTION 'TEST FAIL 22.10: Re-merging an already-merged record was not blocked!';
    END IF;

    -- Approved Gathering Place report v1 MUST be flagged with has_pending_revision = TRUE
    IF NOT EXISTS (SELECT 1 FROM public.gathering_place_monthly_reports WHERE id = v_report_v1 AND has_pending_revision = TRUE) THEN
        RAISE EXCEPTION 'TEST FAIL 22.11: Affected approved report v1 was not flagged for revision after merge!';
    END IF;

    -- Check Individual Analytics RPC includes additionalClasses and excludes is_merged member
    v_analytics_res := public.rpc_get_individual_participation_analytics(
        '2026-11-01'::DATE,
        '2026-11-30'::DATE,
        ARRAY[v_unit_a, v_unit_b],
        ARRAY[v_act_id],
        ARRAY['Barbing'],
        'all',
        NULL
    );
    IF NOT EXISTS (
        SELECT 1
        FROM jsonb_array_elements(v_analytics_res->'attendanceRecords') ar
        WHERE (ar->>'memberId')::UUID = v_mem_a
          AND (ar->'additionalClasses') ? 'Barbing'
    ) THEN
        RAISE EXCEPTION 'TEST FAIL 22.12: Individual analytics RPC did not return consolidated additionalClasses Barbing!';
    END IF;

    -- ------------------------------------------------------------------------
    -- 4. CONTROLLED MERGE REVERSAL PRESERVING POST-MERGE ATTENDANCE
    -- ------------------------------------------------------------------------
    -- Insert valid attendance AFTER merge on Member A in Session S5
    INSERT INTO public.attendance_records (session_id, member_id, recorded_unit_id, selected_class, is_voided)
    VALUES (v_sess_5, v_mem_a, v_unit_a, 'Tailoring', FALSE)
    RETURNING id INTO v_att_c1;

    -- YSA Leader MUST NOT reverse merges
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_ysa_id::text, 'role', 'authenticated')::text, true);
    v_raised := FALSE;
    BEGIN
        PERFORM public.rpc_reverse_participant_merge(v_merge_event_id, 'Unauthorized YSA reversal attempt');
    EXCEPTION WHEN OTHERS THEN
        v_raised := TRUE;
    END;
    IF NOT v_raised THEN
        RAISE EXCEPTION 'TEST FAIL 22.13: YSA Leader was erroneously permitted to reverse a participant merge!';
    END IF;

    -- Counselor reverses merge -> restores B (including MEM-DUP-999), frees A back to NULL, preserves post-merge S5
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_counselor_id::text, 'role', 'authenticated')::text, true);
    v_reverse_res := public.rpc_reverse_participant_merge(v_merge_event_id, 'Verified distinct individuals with similar names');

    SELECT is_merged, member_number INTO v_is_merged, v_mem_num FROM public.members WHERE id = v_mem_b;
    IF v_is_merged OR v_mem_num <> 'MEM-DUP-999' THEN
        RAISE EXCEPTION 'TEST FAIL 22.14: Reversal did not restore member B is_merged=FALSE and member_number MEM-DUP-999!';
    END IF;

    SELECT member_number INTO v_mem_num FROM public.members WHERE id = v_mem_a;
    IF v_mem_num IS NOT NULL THEN
        RAISE EXCEPTION 'TEST FAIL 22.15: Reversal did not restore survivor member A original member_number NULL!';
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM public.attendance_records
        WHERE id = v_att_c1 AND member_id = v_mem_a AND is_voided = FALSE
    ) THEN
        RAISE EXCEPTION 'TEST FAIL 22.16: Reversal improperly altered or deleted post-merge attendance record S5!';
    END IF;

    RAISE NOTICE 'ALL MIGRATION 21 & 22 DATABASE VERIFICATION ASSERTIONS PASSED CLEANLY.';
END $$;

ROLLBACK;
