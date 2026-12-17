-- Rule Book v2 -> v3 idempotent migration: Separate Original vs Penalty Rules
-- Run scripts/backup-db.mjs first before applying to your Supabase database.

-- 1. EXTEND RULES TABLE -----------------------------------------------------

alter table public.rules
  add column if not exists rule_type text not null default 'original',
  add column if not exists penalty_target_days smallint,
  add column if not exists penalty_completed_at timestamptz,
  add column if not exists penalty_review_due_date date;

alter table public.rules drop constraint if exists rules_rule_type_check;
alter table public.rules
  add constraint rules_rule_type_check check (rule_type in ('original', 'penalty'));

alter table public.rules drop constraint if exists rules_status_check;
alter table public.rules
  add constraint rules_status_check check (status in ('active', 'paused', 'retired', 'completed'));

alter table public.rules drop constraint if exists rules_penalty_target_days_check;
alter table public.rules
  add constraint rules_penalty_target_days_check check (
    penalty_target_days is null or penalty_target_days between 1 and 30
  );

alter table public.rule_versions drop constraint if exists rule_versions_status_check;
alter table public.rule_versions
  add constraint rule_versions_status_check check (status in ('active', 'paused', 'retired', 'completed'));

-- Backfill existing penalty rules created via owed_rules fulfillment
update public.rules r
set
  rule_type = 'penalty',
  penalty_target_days = coalesce(r.penalty_target_days, 5),
  penalty_review_due_date = coalesce(r.penalty_review_due_date, ((r.created_at at time zone 'UTC')::date + 7))
where exists (
  select 1 from public.owed_rules o
  where o.fulfilled_by_rule_id = r.id
)
and r.rule_type = 'original';

-- 2. UPDATE ATOMIC FUNCTIONS ------------------------------------------------

create or replace function public.create_rule_with_version(
  p_user_id uuid,
  p_title text,
  p_difficulty smallint,
  p_timezone text default null
)
returns jsonb
language plpgsql
as $$
declare
  v_tz text;
  v_today date;
  v_clean_title text;
  v_rule public.rules;
  v_version public.rule_versions;
begin
  if p_user_id is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;

  v_clean_title := trim(coalesce(p_title, ''));
  if char_length(v_clean_title) < 1 or char_length(v_clean_title) > 200 then
    raise exception 'Rule title must be between 1 and 200 characters.' using errcode = '22023';
  end if;
  if p_difficulty < 1 or p_difficulty > 5 then
    raise exception 'Difficulty must be between 1 and 5.' using errcode = '22023';
  end if;

  v_tz := public.resolve_valid_timezone(p_timezone);
  v_today := (now() at time zone v_tz)::date;

  insert into public.rules (user_id, title, difficulty, is_active, status, rule_type)
  values (p_user_id, v_clean_title, p_difficulty, true, 'active', 'original')
  returning * into v_rule;

  insert into public.rule_versions (user_id, rule_id, title, difficulty, status, effective_from)
  values (p_user_id, v_rule.id, v_clean_title, p_difficulty, 'active', v_today)
  returning * into v_version;

  return jsonb_build_object(
    'rule', to_jsonb(v_rule),
    'version', to_jsonb(v_version)
  );
end;
$$;

create or replace function public.fulfill_owed_rule(
  p_user_id uuid,
  p_owed_rule_id uuid,
  p_title text,
  p_timezone text default null
)
returns jsonb
language plpgsql
as $$
declare
  v_tz text;
  v_today date;
  v_owed public.owed_rules;
  v_new_rule public.rules;
  v_version public.rule_versions;
  v_updated_owed public.owed_rules;
  v_clean_title text;
begin
  if p_user_id is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;

  v_clean_title := trim(coalesce(p_title, ''));
  if char_length(v_clean_title) < 1 or char_length(v_clean_title) > 200 then
    raise exception 'Rule title must be between 1 and 200 characters.' using errcode = '22023';
  end if;

  v_tz := public.resolve_valid_timezone(p_timezone);
  v_today := (now() at time zone v_tz)::date;

  select * into v_owed
  from public.owed_rules
  where id = p_owed_rule_id and user_id = p_user_id
  for update;

  if not found then
    raise exception 'Owed rule not found.' using errcode = 'P0002';
  end if;

  if v_owed.status <> 'open' then
    raise exception 'This owed rule has already been resolved.' using errcode = '22023';
  end if;

  -- Rules created to fill an owed rule are always type 'penalty' (5 kept days, 7-day check-in)
  insert into public.rules (
    user_id,
    title,
    difficulty,
    is_active,
    status,
    rule_type,
    penalty_target_days,
    penalty_review_due_date
  )
  values (
    p_user_id,
    v_clean_title,
    v_owed.difficulty,
    true,
    'active',
    'penalty',
    5,
    v_today + 7
  )
  returning * into v_new_rule;

  insert into public.rule_versions (user_id, rule_id, title, difficulty, status, effective_from)
  values (p_user_id, v_new_rule.id, v_clean_title, v_owed.difficulty, 'active', v_today)
  returning * into v_version;

  update public.owed_rules
  set
    status = 'fulfilled',
    fulfilled_by_rule_id = v_new_rule.id,
    resolved_at = now()
  where id = v_owed.id and user_id = p_user_id
  returning * into v_updated_owed;

  return jsonb_build_object(
    'rule', to_jsonb(v_new_rule),
    'version', to_jsonb(v_version),
    'owed_rule', to_jsonb(v_updated_owed)
  );
end;
$$;

create or replace function public.schedule_rule_change(
  p_user_id uuid,
  p_rule_id uuid,
  p_action text,
  p_title text default null,
  p_difficulty smallint default null,
  p_reason text default null,
  p_timezone text default null
)
returns jsonb
language plpgsql
as $$
declare
  v_tz text;
  v_today date;
  v_tomorrow date;
  v_rule public.rules;
  v_today_ver public.rule_versions;
  v_tomorrow_ver public.rule_versions;
  v_new_title text;
  v_new_diff smallint;
  v_new_status text;
  v_clean_reason text;
  v_version public.rule_versions;
  v_dismissed_count integer := 0;
begin
  if p_user_id is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;

  if p_action not in ('edit', 'pause', 'resume', 'retire', 'harmful_stop', 'restore') then
    raise exception 'Invalid rule lifecycle action.' using errcode = '22023';
  end if;

  v_tz := public.resolve_valid_timezone(p_timezone);
  v_today := (now() at time zone v_tz)::date;
  v_tomorrow := v_today + 1;
  v_clean_reason := nullif(trim(coalesce(p_reason, '')), '');

  select * into v_rule
  from public.rules
  where id = p_rule_id and user_id = p_user_id
  for update;

  if not found then
    raise exception 'Rule not found.' using errcode = 'P0002';
  end if;

  if v_rule.status = 'completed' and p_action <> 'restore' then
    raise exception 'Completed penalty rules cannot be modified.' using errcode = '22023';
  end if;

  -- Penalty rules cannot be retired to escape them, except for health or safety
  if p_action = 'retire' and v_rule.rule_type = 'penalty' then
    raise exception 'Penalty rules cannot be retired unless they harm health or safety.'
      using errcode = '42501';
  end if;

  v_today_ver := public.get_rule_version_for_date(p_user_id, p_rule_id, v_today);

  select * into v_tomorrow_ver
  from public.rule_versions
  where user_id = p_user_id
    and rule_id = p_rule_id
    and effective_from = v_tomorrow
  order by created_at desc
  limit 1;

  if p_action = 'harmful_stop' then
    delete from public.rule_versions
    where user_id = p_user_id
      and rule_id = p_rule_id
      and effective_from > v_today;

    insert into public.rule_versions (user_id, rule_id, title, difficulty, status, effective_from, change_reason)
    values (
      p_user_id,
      p_rule_id,
      coalesce(v_today_ver.title, v_rule.title),
      coalesce(v_today_ver.difficulty, v_rule.difficulty),
      'retired',
      v_today,
      coalesce(v_clean_reason, 'Stopped immediately for health or safety')
    )
    returning * into v_version;

    update public.rules
    set
      is_active = false,
      status = 'retired',
      retired_at = now(),
      retire_reason = coalesce(v_clean_reason, 'Stopped immediately for health or safety'),
      stopped_for_safety = true
    where id = p_rule_id and user_id = p_user_id
    returning * into v_rule;

    with updated_owed as (
      update public.owed_rules
      set
        status = 'dismissed',
        dismiss_source = 'safety_stop',
        dismiss_reason = 'Rule stopped for health or safety',
        resolved_at = now()
      where user_id = p_user_id
        and source_rule_id = p_rule_id
        and status = 'open'
      returning id
    )
    select count(*)::integer into v_dismissed_count from updated_owed;

    return jsonb_build_object(
      'rule', to_jsonb(v_rule),
      'version', to_jsonb(v_version),
      'dismissed_owed_count', v_dismissed_count,
      'effective_from', v_today
    );
  end if;

  if p_action = 'restore' then
    if v_rule.status = 'completed' then
      raise exception 'Completed penalty rules stay completed in History.' using errcode = '22023';
    end if;

    delete from public.rule_versions
    where user_id = p_user_id
      and rule_id = p_rule_id
      and effective_from > v_today;

    insert into public.rule_versions (user_id, rule_id, title, difficulty, status, effective_from, change_reason)
    values (
      p_user_id,
      p_rule_id,
      coalesce(v_today_ver.title, v_rule.title),
      coalesce(v_today_ver.difficulty, v_rule.difficulty),
      'active',
      v_today,
      'Restored rule'
    )
    returning * into v_version;

    update public.rules
    set
      is_active = true,
      status = 'active',
      paused_at = null,
      retired_at = null,
      retire_reason = null,
      stopped_for_safety = false,
      penalty_review_due_date = case
        when v_rule.rule_type = 'penalty' then v_today + 7
        else v_rule.penalty_review_due_date
      end
    where id = p_rule_id and user_id = p_user_id
    returning * into v_rule;

    return jsonb_build_object(
      'rule', to_jsonb(v_rule),
      'version', to_jsonb(v_version),
      'dismissed_owed_count', 0,
      'effective_from', v_today
    );
  end if;

  v_new_title := coalesce(nullif(trim(coalesce(p_title, '')), ''), v_tomorrow_ver.title, v_today_ver.title, v_rule.title);
  if char_length(v_new_title) < 1 or char_length(v_new_title) > 200 then
    raise exception 'Rule title must be between 1 and 200 characters.' using errcode = '22023';
  end if;

  v_new_diff := coalesce(p_difficulty, v_tomorrow_ver.difficulty, v_today_ver.difficulty, v_rule.difficulty);
  if v_new_diff < 1 or v_new_diff > 5 then
    raise exception 'Difficulty must be between 1 and 5.' using errcode = '22023';
  end if;

  if p_action = 'edit' then
    v_new_status := coalesce(v_tomorrow_ver.status, v_today_ver.status, v_rule.status);
  elsif p_action = 'pause' then
    v_new_status := 'paused';
  elsif p_action = 'resume' then
    v_new_status := 'active';
  elsif p_action = 'retire' then
    if v_clean_reason is null or char_length(v_clean_reason) < 2 then
      raise exception 'Please share a short reason when retiring a rule.' using errcode = '22023';
    end if;
    v_new_status := 'retired';
  end if;

  if v_tomorrow_ver.id is not null then
    update public.rule_versions
    set
      title = v_new_title,
      difficulty = v_new_diff,
      status = v_new_status,
      change_reason = coalesce(v_clean_reason, v_tomorrow_ver.change_reason)
    where id = v_tomorrow_ver.id
    returning * into v_version;
  else
    insert into public.rule_versions (user_id, rule_id, title, difficulty, status, effective_from, change_reason)
    values (p_user_id, p_rule_id, v_new_title, v_new_diff, v_new_status, v_tomorrow, v_clean_reason)
    returning * into v_version;
  end if;

  if p_action = 'retire' then
    update public.rules
    set retire_reason = v_clean_reason
    where id = p_rule_id and user_id = p_user_id
    returning * into v_rule;
  end if;

  return jsonb_build_object(
    'rule', to_jsonb(v_rule),
    'version', to_jsonb(v_version),
    'dismissed_owed_count', 0,
    'effective_from', v_tomorrow
  );
end;
$$;

create or replace function public.review_penalty_rule(
  p_user_id uuid,
  p_rule_id uuid,
  p_action text,
  p_new_title text default null,
  p_new_difficulty smallint default null,
  p_timezone text default null
)
returns jsonb
language plpgsql
as $$
declare
  v_tz text;
  v_today date;
  v_rule public.rules;
  v_today_ver public.rule_versions;
  v_clean_title text;
  v_target_diff smallint;
  v_has_today_checkin boolean := false;
  v_effective_date date;
  v_version public.rule_versions;
begin
  if p_user_id is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;

  if p_action not in ('continue', 'shrink') then
    raise exception 'Invalid penalty review action.' using errcode = '22023';
  end if;

  v_tz := public.resolve_valid_timezone(p_timezone);
  v_today := (now() at time zone v_tz)::date;

  select * into v_rule
  from public.rules
  where id = p_rule_id and user_id = p_user_id
  for update;

  if not found then
    raise exception 'Rule not found.' using errcode = 'P0002';
  end if;

  if v_rule.rule_type <> 'penalty' then
    raise exception 'Only penalty rules use the 7-day review flow.' using errcode = '22023';
  end if;

  if v_rule.status <> 'active' then
    raise exception 'Only active penalty rules can be continued or shrunk.' using errcode = '22023';
  end if;

  if p_action = 'continue' then
    update public.rules
    set penalty_review_due_date = v_today + 7
    where id = p_rule_id and user_id = p_user_id
    returning * into v_rule;

    return jsonb_build_object(
      'rule', to_jsonb(v_rule),
      'version', null,
      'effective_from', v_today
    );
  end if;

  -- Shrink: lighter wording and/or same or lower difficulty, plus 7 more days
  v_today_ver := public.get_rule_version_for_date(p_user_id, p_rule_id, v_today);
  v_clean_title := trim(coalesce(p_new_title, ''));
  if char_length(v_clean_title) < 1 or char_length(v_clean_title) > 200 then
    raise exception 'Shrunk rule wording must be between 1 and 200 characters.' using errcode = '22023';
  end if;

  v_target_diff := coalesce(p_new_difficulty, coalesce(v_today_ver.difficulty, v_rule.difficulty));
  if v_target_diff < 1 or v_target_diff > coalesce(v_today_ver.difficulty, v_rule.difficulty) then
    raise exception 'Shrunk difficulty must be between 1 and the current difficulty (%).',
      coalesce(v_today_ver.difficulty, v_rule.difficulty)
      using errcode = '22023';
  end if;

  select exists (
    select 1 from public.checkins
    where user_id = p_user_id and rule_id = p_rule_id and checkin_date = v_today
  ) into v_has_today_checkin;

  -- If already checked in today, apply shrunk wording from tomorrow so today's check-in stays intact; otherwise apply today
  v_effective_date := case when v_has_today_checkin then v_today + 1 else v_today end;

  delete from public.rule_versions
  where user_id = p_user_id
    and rule_id = p_rule_id
    and effective_from >= v_effective_date;

  insert into public.rule_versions (
    user_id,
    rule_id,
    title,
    difficulty,
    status,
    effective_from,
    change_reason
  )
  values (
    p_user_id,
    p_rule_id,
    v_clean_title,
    v_target_diff,
    'active',
    v_effective_date,
    'Shrunk after 7-day penalty review'
  )
  returning * into v_version;

  update public.rules
  set penalty_review_due_date = v_today + 7
  where id = p_rule_id and user_id = p_user_id
  returning * into v_rule;

  return jsonb_build_object(
    'rule', to_jsonb(v_rule),
    'version', to_jsonb(v_version),
    'effective_from', v_effective_date
  );
end;
$$;

create or replace function public.record_checkin(
  p_user_id uuid,
  p_rule_id uuid,
  p_checkin_date date,
  p_status text,
  p_note text default null,
  p_timezone text default null
)
returns jsonb
language plpgsql
as $$
declare
  v_tz text;
  v_today date;
  v_rule public.rules;
  v_version public.rule_versions;
  v_eff_status text;
  v_eff_title text;
  v_eff_diff smallint;
  v_existing public.checkins;
  v_result public.checkins;
  v_clean_note text;
  v_owed public.owed_rules;
  v_token_refunded boolean := false;
  v_rewards public.user_rewards;
  v_penalty_kept integer := 0;
  v_penalty_completed boolean := false;
begin
  if p_user_id is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;

  if p_status not in ('done', 'missed') then
    raise exception 'Invalid check-in status.' using errcode = '22023';
  end if;

  v_tz := public.resolve_valid_timezone(p_timezone);
  perform set_config('app.user_timezone', v_tz, true);
  v_today := (now() at time zone v_tz)::date;

  if p_checkin_date <> v_today then
    raise exception 'You can only record done or missed for today (%).' , v_today
      using errcode = '42501';
  end if;

  select * into v_rule
  from public.rules
  where id = p_rule_id and user_id = p_user_id
  for update;

  if not found then
    raise exception 'Rule not found.' using errcode = 'P0002';
  end if;

  v_version := public.get_rule_version_for_date(p_user_id, p_rule_id, v_today);
  v_eff_status := coalesce(v_version.status, v_rule.status);
  v_eff_title := coalesce(v_version.title, v_rule.title);
  v_eff_diff := coalesce(v_version.difficulty, v_rule.difficulty);

  select * into v_existing
  from public.checkins
  where rule_id = p_rule_id and checkin_date = p_checkin_date and user_id = p_user_id;

  if not found and v_eff_status <> 'active' then
    raise exception 'Paused, retired, or completed rules cannot receive new check-ins today.'
      using errcode = '42501';
  end if;

  v_clean_note := nullif(trim(coalesce(p_note, '')), '');

  insert into public.checkins (
    user_id,
    rule_id,
    checkin_date,
    status,
    note,
    skip_reason,
    skip_category,
    skip_verdict,
    skip_reply,
    declined_seen_at,
    is_honest_override,
    override_note,
    rule_title_snapshot,
    rule_difficulty_snapshot
  )
  values (
    p_user_id,
    p_rule_id,
    p_checkin_date,
    p_status,
    v_clean_note,
    null,
    null,
    null,
    null,
    null,
    false,
    null,
    v_eff_title,
    v_eff_diff
  )
  on conflict (rule_id, checkin_date)
  do update set
    status = excluded.status,
    note = excluded.note,
    skip_reason = null,
    skip_category = null,
    skip_verdict = null,
    skip_reply = null,
    declined_seen_at = null,
    is_honest_override = false,
    override_note = null,
    rule_title_snapshot = coalesce(checkins.rule_title_snapshot, excluded.rule_title_snapshot),
    rule_difficulty_snapshot = coalesce(checkins.rule_difficulty_snapshot, excluded.rule_difficulty_snapshot),
    updated_at = now()
  returning * into v_result;

  -- Only original rules create or reopen owed rules on miss
  if p_status = 'missed' and v_rule.rule_type = 'original' then
    insert into public.owed_rules (user_id, source_rule_id, checkin_id, difficulty, status)
    values (p_user_id, p_rule_id, v_result.id, v_eff_diff, 'open')
    on conflict (checkin_id)
    do update set
      status = 'open',
      dismiss_source = null,
      dismiss_reason = null,
      resolved_at = null
    where owed_rules.status = 'dismissed'
      and owed_rules.dismiss_source in ('corrected_done', 'pending_skip', 'skip_approved');
  elsif p_status = 'done' and v_rule.rule_type = 'original' then
    select * into v_owed
    from public.owed_rules
    where checkin_id = v_result.id and user_id = p_user_id
    for update;

    if found then
      if v_owed.status = 'open' then
        update public.owed_rules
        set
          status = 'dismissed',
          dismiss_source = 'corrected_done',
          dismiss_reason = 'Corrected check-in to done',
          resolved_at = now()
        where id = v_owed.id;
      elsif v_owed.status = 'token_relieved' then
        update public.owed_rules
        set
          status = 'dismissed',
          dismiss_source = 'corrected_done',
          dismiss_reason = 'Corrected check-in to done (token refunded)',
          resolved_at = now()
        where id = v_owed.id;

        insert into public.user_rewards (user_id) values (p_user_id) on conflict (user_id) do nothing;
        update public.user_rewards
        set relief_tokens = least(3, relief_tokens + 1)
        where user_id = p_user_id;
        v_token_refunded := true;
      end if;
    end if;
  end if;

  -- Penalty rule completion tracking (5 distinct kept days)
  if v_rule.rule_type = 'penalty' then
    select count(*)::integer into v_penalty_kept
    from public.checkins
    where user_id = p_user_id
      and rule_id = p_rule_id
      and status = 'done';

    if v_penalty_kept >= coalesce(v_rule.penalty_target_days, 5) then
      v_penalty_completed := true;
      if v_rule.status <> 'completed' then
        delete from public.rule_versions
        where user_id = p_user_id and rule_id = p_rule_id and effective_from > v_today;

        insert into public.rule_versions (
          user_id, rule_id, title, difficulty, status, effective_from, change_reason
        )
        values (
          p_user_id, p_rule_id, v_eff_title, v_eff_diff, 'completed', v_today, 'Completed 5 kept days'
        );

        update public.rules
        set
          is_active = false,
          status = 'completed',
          penalty_completed_at = now()
        where id = p_rule_id and user_id = p_user_id;
      end if;
    elsif v_rule.status = 'completed' and v_penalty_kept < coalesce(v_rule.penalty_target_days, 5) then
      -- If user edited day 5 from done -> missed on the same day, revert completion
      insert into public.rule_versions (
        user_id, rule_id, title, difficulty, status, effective_from, change_reason
      )
      values (
        p_user_id, p_rule_id, v_eff_title, v_eff_diff, 'active', v_today, 'Reopened after check-in edit'
      );

      update public.rules
      set
        is_active = true,
        status = 'active',
        penalty_completed_at = null
      where id = p_rule_id and user_id = p_user_id;
    end if;
  end if;

  v_rewards := public.sync_user_rewards(p_user_id);

  return jsonb_build_object(
    'checkin', to_jsonb(v_result),
    'rewards', to_jsonb(v_rewards),
    'token_refunded', v_token_refunded,
    'penalty_kept_count', v_penalty_kept,
    'penalty_completed', v_penalty_completed
  );
end;
$$;

create or replace function public.record_skip_checkin(
  p_user_id uuid,
  p_rule_id uuid,
  p_checkin_date date,
  p_status text,
  p_skip_reason text default null,
  p_skip_category text default null,
  p_skip_verdict text default null,
  p_skip_reply text default null,
  p_is_honest_override boolean default false,
  p_override_note text default null,
  p_declined_seen_at timestamptz default null,
  p_timezone text default null
)
returns jsonb
language plpgsql
as $$
declare
  v_tz text;
  v_today date;
  v_rule public.rules;
  v_version public.rule_versions;
  v_eff_status text;
  v_eff_title text;
  v_eff_diff smallint;
  v_existing public.checkins;
  v_result public.checkins;
  v_owed public.owed_rules;
  v_token_refunded boolean := false;
  v_kept_replacement_rule boolean := false;
  v_rewards public.user_rewards;
begin
  if p_user_id is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;

  if p_status not in ('skipped', 'pending_skip', 'missed') then
    raise exception 'Invalid skip/appeal status.' using errcode = '22023';
  end if;

  v_tz := public.resolve_valid_timezone(p_timezone);
  perform set_config('app.user_timezone', v_tz, true);
  v_today := (now() at time zone v_tz)::date;

  select * into v_rule
  from public.rules
  where id = p_rule_id and user_id = p_user_id;

  if not found then
    raise exception 'Rule not found.' using errcode = 'P0002';
  end if;

  v_version := public.get_rule_version_for_date(p_user_id, p_rule_id, p_checkin_date);
  v_eff_status := coalesce(v_version.status, v_rule.status);
  v_eff_title := coalesce(v_version.title, v_rule.title);
  v_eff_diff := coalesce(v_version.difficulty, v_rule.difficulty);

  select * into v_existing
  from public.checkins
  where rule_id = p_rule_id and checkin_date = p_checkin_date and user_id = p_user_id
  for update;

  if p_checkin_date = v_today then
    if not found and v_eff_status <> 'active' then
      raise exception 'Paused, retired, or completed rules cannot receive new check-ins today.'
        using errcode = '42501';
    end if;
  else
    if not found then
      raise exception 'Past appeals are only allowed on existing missed check-ins.'
        using errcode = '42501';
    end if;
    if p_checkin_date >= (v_today - 7) then
      if v_existing.status not in ('missed', 'pending_skip') then
        raise exception 'Only missed or pending check-ins can be appealed.'
          using errcode = '42501';
      end if;
    else
      if v_existing.status <> 'pending_skip' then
        raise exception 'Past appeals are only allowed within 7 days.'
          using errcode = '42501';
      end if;
      if p_status = 'pending_skip' or (p_status = 'skipped' and not coalesce(p_is_honest_override, false)) then
        raise exception 'This pending skip is older than 7 days. Please accept the miss or use the honest override.'
          using errcode = '42501';
      end if;
    end if;
  end if;

  insert into public.checkins (
    user_id,
    rule_id,
    checkin_date,
    status,
    note,
    skip_reason,
    skip_category,
    skip_verdict,
    skip_reply,
    declined_seen_at,
    is_honest_override,
    override_note,
    rule_title_snapshot,
    rule_difficulty_snapshot
  )
  values (
    p_user_id,
    p_rule_id,
    p_checkin_date,
    p_status,
    case when v_existing.id is not null then v_existing.note else null end,
    nullif(trim(coalesce(p_skip_reason, '')), ''),
    nullif(trim(coalesce(p_skip_category, '')), ''),
    p_skip_verdict,
    nullif(trim(coalesce(p_skip_reply, '')), ''),
    p_declined_seen_at,
    coalesce(p_is_honest_override, false),
    nullif(trim(coalesce(p_override_note, '')), ''),
    v_eff_title,
    v_eff_diff
  )
  on conflict (rule_id, checkin_date)
  do update set
    status = excluded.status,
    skip_reason = coalesce(excluded.skip_reason, checkins.skip_reason),
    skip_category = coalesce(excluded.skip_category, checkins.skip_category),
    skip_verdict = excluded.skip_verdict,
    skip_reply = excluded.skip_reply,
    declined_seen_at = excluded.declined_seen_at,
    is_honest_override = excluded.is_honest_override,
    override_note = excluded.override_note,
    rule_title_snapshot = coalesce(checkins.rule_title_snapshot, excluded.rule_title_snapshot),
    rule_difficulty_snapshot = coalesce(checkins.rule_difficulty_snapshot, excluded.rule_difficulty_snapshot),
    updated_at = now()
  returning * into v_result;

  -- Penalty rules never create owed rules on miss
  if p_status = 'missed' and v_rule.rule_type = 'original' then
    insert into public.owed_rules (user_id, source_rule_id, checkin_id, difficulty, status)
    values (p_user_id, p_rule_id, v_result.id, v_eff_diff, 'open')
    on conflict (checkin_id)
    do update set
      status = 'open',
      dismiss_source = null,
      dismiss_reason = null,
      resolved_at = null
    where owed_rules.status = 'dismissed'
      and owed_rules.dismiss_source in ('corrected_done', 'pending_skip', 'skip_approved');
  elsif p_status <> 'missed' and v_rule.rule_type = 'original' then
    select * into v_owed
    from public.owed_rules
    where checkin_id = v_result.id and user_id = p_user_id
    for update;

    if found then
      if v_owed.status = 'open' then
        update public.owed_rules
        set
          status = 'dismissed',
          dismiss_source = case when p_status = 'pending_skip' then 'pending_skip' else 'skip_approved' end,
          dismiss_reason = case when p_status = 'pending_skip' then 'Pending skip review (no penalty)' else 'Skip appeal approved' end,
          resolved_at = now()
        where id = v_owed.id;
      elsif v_owed.status = 'token_relieved' and p_status = 'skipped' then
        update public.owed_rules
        set
          status = 'dismissed',
          dismiss_source = 'skip_approved',
          dismiss_reason = 'Skip appeal approved (token refunded)',
          resolved_at = now()
        where id = v_owed.id;

        insert into public.user_rewards (user_id) values (p_user_id) on conflict (user_id) do nothing;
        update public.user_rewards
        set relief_tokens = least(3, relief_tokens + 1)
        where user_id = p_user_id;
        v_token_refunded := true;
      elsif v_owed.status = 'fulfilled' and p_status = 'skipped' then
        v_kept_replacement_rule := true;
      end if;
    end if;
  end if;

  v_rewards := public.sync_user_rewards(p_user_id);

  return jsonb_build_object(
    'checkin', to_jsonb(v_result),
    'rewards', to_jsonb(v_rewards),
    'token_refunded', v_token_refunded,
    'kept_replacement_rule', v_kept_replacement_rule
  );
end;
$$;

create or replace function public.expire_stale_pending_skips(
  p_user_id uuid,
  p_timezone text default null
)
returns integer
language plpgsql
as $$
declare
  v_tz text;
  v_expired_row public.checkins;
  v_rule_type text;
  v_rule_diff smallint;
  v_count integer := 0;
begin
  if p_user_id is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;

  v_tz := public.resolve_valid_timezone(p_timezone);
  perform set_config('app.user_timezone', v_tz, true);

  for v_expired_row in
    select *
    from public.checkins
    where user_id = p_user_id
      and status = 'pending_skip'
      and skip_verdict = 'declined'
      and declined_seen_at is not null
      and now() >= declined_seen_at + interval '48 hours'
    for update
  loop
    select rule_type, difficulty into v_rule_type, v_rule_diff
    from public.rules
    where id = v_expired_row.rule_id;

    update public.checkins
    set
      status = 'missed',
      skip_reply = coalesce(skip_reply, 'Declined appeal expired after 48 hours without follow-up.'),
      updated_at = now()
    where id = v_expired_row.id;

    if v_rule_type = 'original' then
      insert into public.owed_rules (
        user_id,
        source_rule_id,
        checkin_id,
        difficulty,
        status
      )
      values (
        p_user_id,
        v_expired_row.rule_id,
        v_expired_row.id,
        coalesce(v_expired_row.rule_difficulty_snapshot, v_rule_diff),
        'open'
      )
      on conflict (checkin_id)
      do update set
        status = 'open',
        dismiss_source = null,
        dismiss_reason = null,
        resolved_at = null
      where owed_rules.status = 'dismissed'
        and owed_rules.dismiss_source in ('corrected_done', 'pending_skip', 'skip_approved');
    end if;

    v_count := v_count + 1;
  end loop;

  return v_count;
end;
$$;

revoke all on function public.review_penalty_rule(uuid, uuid, text, text, smallint, text) from public, anon, authenticated;
grant execute on function public.review_penalty_rule(uuid, uuid, text, text, smallint, text) to service_role;
