-- Rule Book v1 -> v2 idempotent migration
-- IMPORTANT: Run scripts/backup-db.mjs and test on a copy/staging database first!

create extension if not exists pgcrypto;

-- 1. EXTEND EXISTING TABLES SAFELY ------------------------------------------

alter table public.rules
  add column if not exists status text not null default 'active',
  add column if not exists paused_at timestamptz,
  add column if not exists retired_at timestamptz,
  add column if not exists retire_reason text,
  add column if not exists stopped_for_safety boolean not null default false;

alter table public.rules drop constraint if exists rules_status_check;
alter table public.rules
  add constraint rules_status_check check (status in ('active', 'paused', 'retired'));

alter table public.rules drop constraint if exists rules_retire_reason_check;
alter table public.rules
  add constraint rules_retire_reason_check check (retire_reason is null or char_length(retire_reason) <= 300);

update public.rules
set status = case when is_active then 'active' else 'paused' end
where status is null or (not is_active and status = 'active');

create table if not exists public.rule_versions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  rule_id uuid not null references public.rules(id) on delete cascade,
  title text not null check (char_length(trim(title)) between 1 and 200),
  difficulty smallint not null check (difficulty between 1 and 5),
  status text not null default 'active' check (status in ('active', 'paused', 'retired')),
  effective_from date not null,
  change_reason text check (change_reason is null or char_length(change_reason) <= 300),
  created_at timestamptz not null default now()
);

create index if not exists rule_versions_rule_effective_idx
  on public.rule_versions (rule_id, effective_from desc, created_at desc);

alter table public.checkins
  add column if not exists skip_reason text,
  add column if not exists skip_category text,
  add column if not exists skip_verdict text,
  add column if not exists skip_reply text,
  add column if not exists declined_seen_at timestamptz,
  add column if not exists is_honest_override boolean not null default false,
  add column if not exists override_note text,
  add column if not exists rule_title_snapshot text,
  add column if not exists rule_difficulty_snapshot smallint;

alter table public.checkins drop constraint if exists checkins_status_check;
alter table public.checkins
  add constraint checkins_status_check check (status in ('done', 'missed', 'skipped', 'pending_skip'));

alter table public.checkins drop constraint if exists checkins_skip_reason_check;
alter table public.checkins
  add constraint checkins_skip_reason_check check (skip_reason is null or char_length(skip_reason) <= 300);

alter table public.checkins drop constraint if exists checkins_skip_category_check;
alter table public.checkins
  add constraint checkins_skip_category_check check (skip_category is null or char_length(skip_category) <= 80);

alter table public.checkins drop constraint if exists checkins_skip_verdict_check;
alter table public.checkins
  add constraint checkins_skip_verdict_check check (
    skip_verdict is null or skip_verdict in ('approved', 'declined', 'pending', 'overridden', 'danger_approved')
  );

alter table public.checkins drop constraint if exists checkins_skip_reply_check;
alter table public.checkins
  add constraint checkins_skip_reply_check check (skip_reply is null or char_length(skip_reply) <= 800);

alter table public.checkins drop constraint if exists checkins_override_note_check;
alter table public.checkins
  add constraint checkins_override_note_check check (override_note is null or char_length(override_note) <= 500);

alter table public.checkins drop constraint if exists checkins_rule_title_snapshot_check;
alter table public.checkins
  add constraint checkins_rule_title_snapshot_check check (
    rule_title_snapshot is null or char_length(rule_title_snapshot) <= 200
  );

alter table public.checkins drop constraint if exists checkins_rule_difficulty_snapshot_check;
alter table public.checkins
  add constraint checkins_rule_difficulty_snapshot_check check (
    rule_difficulty_snapshot is null or rule_difficulty_snapshot between 1 and 5
  );

alter table public.owed_rules
  add column if not exists dismiss_source text,
  add column if not exists dismiss_reason text,
  add column if not exists resolved_at timestamptz;

alter table public.owed_rules drop constraint if exists owed_rules_status_check;
alter table public.owed_rules
  add constraint owed_rules_status_check check (status in ('open', 'fulfilled', 'dismissed', 'token_relieved'));

alter table public.owed_rules drop constraint if exists owed_rules_dismiss_source_check;
alter table public.owed_rules
  add constraint owed_rules_dismiss_source_check check (
    dismiss_source is null or dismiss_source in ('user', 'corrected_done', 'skip_approved', 'pending_skip', 'safety_stop')
  );

alter table public.owed_rules drop constraint if exists owed_rules_dismiss_reason_check;
alter table public.owed_rules
  add constraint owed_rules_dismiss_reason_check check (dismiss_reason is null or char_length(dismiss_reason) <= 300);

update public.owed_rules
set dismiss_source = 'user'
where status = 'dismissed' and dismiss_source is null;

create table if not exists public.user_rewards (
  user_id uuid primary key references auth.users(id) on delete cascade,
  relief_tokens smallint not null default 0 check (relief_tokens between 0 and 3),
  highest_kept_milestone integer not null default 0 check (highest_kept_milestone >= 0),
  max_kept_ever integer not null default 0 check (max_kept_ever >= 0),
  selected_pen_color text not null default 'classic-blue' check (char_length(selected_pen_color) between 1 and 40),
  selected_paper_style text not null default 'cream-lined' check (char_length(selected_paper_style) between 1 and 40),
  selected_sticker text check (selected_sticker is null or char_length(selected_sticker) between 1 and 40),
  updated_at timestamptz not null default now()
);

-- 2. BACKFILL EXISTING DATA -------------------------------------------------

insert into public.rule_versions (user_id, rule_id, title, difficulty, status, effective_from)
select
  r.user_id,
  r.id,
  r.title,
  r.difficulty,
  r.status,
  (r.created_at at time zone 'UTC')::date
from public.rules r
where not exists (
  select 1 from public.rule_versions rv where rv.rule_id = r.id
);

-- Temporarily disable same-day guard while backfilling rule snapshots on past check-ins
do $$
begin
  if exists (select 1 from pg_trigger where tgname = 'checkins_same_day_guard') then
    alter table public.checkins disable trigger checkins_same_day_guard;
  end if;
end $$;

update public.checkins c
set
  rule_title_snapshot = coalesce(c.rule_title_snapshot, r.title),
  rule_difficulty_snapshot = coalesce(c.rule_difficulty_snapshot, r.difficulty)
from public.rules r
where c.rule_id = r.id
  and (c.rule_title_snapshot is null or c.rule_difficulty_snapshot is null);

do $$
begin
  if exists (select 1 from pg_trigger where tgname = 'checkins_same_day_guard') then
    alter table public.checkins enable trigger checkins_same_day_guard;
  end if;
end $$;

-- 3. DROP LEGACY V1 RPC SIGNATURES ------------------------------------------

drop function if exists public.record_checkin(uuid, date, text, text, text);
drop function if exists public.fulfill_owed_rule(uuid, text);
drop function if exists public.dismiss_owed_rule(uuid, text);

-- 4. TRIGGERS, RLS, GRANTS & V2 RPCS ----------------------------------------

create or replace function public.touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists user_rewards_touch_updated_at on public.user_rewards;
create trigger user_rewards_touch_updated_at
  before update on public.user_rewards
  for each row execute function public.touch_updated_at();

create or replace function public.enforce_checkin_same_day()
returns trigger
language plpgsql
as $$
declare
  v_tz text;
  v_today date;
begin
  v_tz := public.resolve_valid_timezone(null);
  v_today := (now() at time zone v_tz)::date;

  if new.checkin_date = v_today then
    if tg_op = 'UPDATE' and old.checkin_date <> v_today then
      raise exception 'Check-in date cannot be changed.' using errcode = '42501';
    end if;
    return new;
  end if;

  if tg_op = 'UPDATE' and old.checkin_date = new.checkin_date then
    if old.checkin_date between (v_today - 7) and (v_today - 1)
       and old.status in ('missed', 'pending_skip')
       and new.status in ('skipped', 'pending_skip', 'missed') then
      return new;
    end if;

    if old.checkin_date < (v_today - 7)
       and old.status = 'pending_skip'
       and (
         new.status = 'missed'
         or (new.status = 'skipped' and new.is_honest_override = true)
       ) then
      return new;
    end if;
  end if;

  raise exception 'Check-ins can only be recorded or edited for today (%) in timezone %. Past appeals are only allowed on existing misses within 7 days.', v_today, v_tz
    using errcode = '42501';
end;
$$;

drop trigger if exists checkins_same_day_guard on public.checkins;
create trigger checkins_same_day_guard
  before insert or update on public.checkins
  for each row execute function public.enforce_checkin_same_day();

alter table public.rules enable row level security;
alter table public.rule_versions enable row level security;
alter table public.checkins enable row level security;
alter table public.owed_rules enable row level security;
alter table public.user_rewards enable row level security;
alter table public.chat_messages enable row level security;

drop policy if exists "rules_select_own" on public.rules;
drop policy if exists "rules_insert_own" on public.rules;
drop policy if exists "rules_update_own" on public.rules;
create policy "rules_select_own"
  on public.rules for select
  using (auth.uid() = user_id);

drop policy if exists "rule_versions_select_own" on public.rule_versions;
create policy "rule_versions_select_own"
  on public.rule_versions for select
  using (
    auth.uid() = user_id
    and exists (
      select 1 from public.rules r
      where r.id = rule_id and r.user_id = auth.uid()
    )
  );

drop policy if exists "checkins_select_own" on public.checkins;
drop policy if exists "checkins_insert_own" on public.checkins;
drop policy if exists "checkins_update_own" on public.checkins;
create policy "checkins_select_own"
  on public.checkins for select
  using (
    auth.uid() = user_id
    and exists (
      select 1 from public.rules r
      where r.id = rule_id and r.user_id = auth.uid()
    )
  );

drop policy if exists "owed_rules_select_own" on public.owed_rules;
drop policy if exists "owed_rules_insert_own" on public.owed_rules;
drop policy if exists "owed_rules_update_own" on public.owed_rules;
drop policy if exists "owed_rules_delete_open_own" on public.owed_rules;
create policy "owed_rules_select_own"
  on public.owed_rules for select
  using (
    auth.uid() = user_id
    and exists (
      select 1 from public.rules r
      where r.id = source_rule_id and r.user_id = auth.uid()
    )
    and exists (
      select 1 from public.checkins c
      where c.id = checkin_id and c.user_id = auth.uid()
    )
  );

drop policy if exists "user_rewards_select_own" on public.user_rewards;
create policy "user_rewards_select_own"
  on public.user_rewards for select
  using (auth.uid() = user_id);

drop policy if exists "chat_messages_select_own" on public.chat_messages;
drop policy if exists "chat_messages_insert_own" on public.chat_messages;
drop policy if exists "chat_messages_delete_own" on public.chat_messages;
create policy "chat_messages_select_own"
  on public.chat_messages for select
  using (auth.uid() = user_id);

revoke all on public.rules from public, anon, authenticated;
revoke all on public.rule_versions from public, anon, authenticated;
revoke all on public.checkins from public, anon, authenticated;
revoke all on public.owed_rules from public, anon, authenticated;
revoke all on public.user_rewards from public, anon, authenticated;
revoke all on public.chat_messages from public, anon, authenticated;

grant usage on schema public to authenticated, service_role;
grant select on public.rules to authenticated;
grant select on public.rule_versions to authenticated;
grant select on public.checkins to authenticated;
grant select on public.owed_rules to authenticated;
grant select on public.user_rewards to authenticated;
grant select on public.chat_messages to authenticated;

grant all on public.rules to service_role;
grant all on public.rule_versions to service_role;
grant all on public.checkins to service_role;
grant all on public.owed_rules to service_role;
grant all on public.user_rewards to service_role;
grant all on public.chat_messages to service_role;

create or replace function public.get_rule_version_for_date(
  p_user_id uuid,
  p_rule_id uuid,
  p_date date
)
returns public.rule_versions
language sql
stable
as $$
  select rv.*
  from public.rule_versions rv
  where rv.user_id = p_user_id
    and rv.rule_id = p_rule_id
    and rv.effective_from <= p_date
  order by rv.effective_from desc, rv.created_at desc
  limit 1;
$$;

create or replace function public.sync_user_rewards(p_user_id uuid)
returns public.user_rewards
language plpgsql
as $$
declare
  v_kept_count integer;
  v_rewards public.user_rewards;
  v_target_milestone integer;
  v_new_tokens integer;
  v_steps integer;
begin
  if p_user_id is null then
    raise exception 'User ID required.' using errcode = '42501';
  end if;

  insert into public.user_rewards (user_id)
  values (p_user_id)
  on conflict (user_id) do nothing;

  select * into v_rewards
  from public.user_rewards
  where user_id = p_user_id
  for update;

  select count(*)::integer into v_kept_count
  from public.checkins
  where user_id = p_user_id
    and status = 'done';

  v_target_milestone := (v_kept_count / 7) * 7;
  v_new_tokens := v_rewards.relief_tokens;

  if v_target_milestone > v_rewards.highest_kept_milestone then
    v_steps := (v_target_milestone - v_rewards.highest_kept_milestone) / 7;
    v_new_tokens := least(3, v_rewards.relief_tokens + v_steps);
  end if;

  update public.user_rewards
  set
    relief_tokens = v_new_tokens,
    highest_kept_milestone = greatest(v_rewards.highest_kept_milestone, v_target_milestone),
    max_kept_ever = greatest(v_rewards.max_kept_ever, v_kept_count)
  where user_id = p_user_id
  returning * into v_rewards;

  return v_rewards;
end;
$$;

-- Backfill rewards for existing users
do $$
declare
  v_uid uuid;
begin
  for v_uid in select distinct user_id from public.rules loop
    perform public.sync_user_rewards(v_uid);
  end loop;
end $$;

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

  insert into public.rules (user_id, title, difficulty, is_active, status)
  values (p_user_id, v_clean_title, p_difficulty, true, 'active')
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
      stopped_for_safety = false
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
  where id = p_rule_id and user_id = p_user_id;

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
    raise exception 'Paused or retired rules cannot receive new check-ins today.'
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

  if p_status = 'missed' then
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
  elsif p_status = 'done' then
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

  v_rewards := public.sync_user_rewards(p_user_id);

  return jsonb_build_object(
    'checkin', to_jsonb(v_result),
    'rewards', to_jsonb(v_rewards),
    'token_refunded', v_token_refunded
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
      raise exception 'Paused or retired rules cannot receive new check-ins today.'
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

  if p_status = 'missed' then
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
  else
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

create or replace function public.mark_declined_skips_seen(
  p_user_id uuid,
  p_checkin_ids uuid[]
)
returns integer
language plpgsql
as $$
declare
  v_count integer := 0;
begin
  if p_user_id is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;

  with updated as (
    update public.checkins
    set declined_seen_at = now()
    where user_id = p_user_id
      and id = any(p_checkin_ids)
      and status = 'pending_skip'
      and skip_verdict = 'declined'
      and declined_seen_at is null
    returning id
  )
  select count(*)::integer into v_count from updated;

  return v_count;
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
    update public.checkins
    set
      status = 'missed',
      skip_reply = coalesce(skip_reply, 'Declined appeal expired after 48 hours without follow-up.'),
      updated_at = now()
    where id = v_expired_row.id;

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
      coalesce(v_expired_row.rule_difficulty_snapshot, (select difficulty from public.rules where id = v_expired_row.rule_id)),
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

    v_count := v_count + 1;
  end loop;

  return v_count;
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

  insert into public.rules (user_id, title, difficulty, is_active, status)
  values (p_user_id, v_clean_title, v_owed.difficulty, true, 'active')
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

create or replace function public.dismiss_owed_rule(
  p_user_id uuid,
  p_owed_rule_id uuid,
  p_reason text
)
returns public.owed_rules
language plpgsql
as $$
declare
  v_clean_reason text;
  v_updated public.owed_rules;
begin
  if p_user_id is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;

  v_clean_reason := trim(coalesce(p_reason, ''));
  if char_length(v_clean_reason) < 3 or char_length(v_clean_reason) > 300 then
    raise exception 'Please share a short honest reason (3–300 characters) to dismiss an owed rule.'
      using errcode = '22023';
  end if;

  update public.owed_rules
  set
    status = 'dismissed',
    dismiss_source = 'user',
    dismiss_reason = v_clean_reason,
    resolved_at = now()
  where id = p_owed_rule_id
    and user_id = p_user_id
    and status = 'open'
  returning * into v_updated;

  if not found then
    raise exception 'Open owed rule not found.' using errcode = 'P0002';
  end if;

  return v_updated;
end;
$$;

create or replace function public.use_relief_token(
  p_user_id uuid,
  p_owed_rule_id uuid
)
returns jsonb
language plpgsql
as $$
declare
  v_rewards public.user_rewards;
  v_owed public.owed_rules;
begin
  if p_user_id is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;

  select * into v_rewards
  from public.user_rewards
  where user_id = p_user_id
  for update;

  if not found or v_rewards.relief_tokens < 1 then
    raise exception 'You do not have a relief token available yet.' using errcode = '22023';
  end if;

  select * into v_owed
  from public.owed_rules
  where id = p_owed_rule_id and user_id = p_user_id
  for update;

  if not found or v_owed.status <> 'open' then
    raise exception 'Open owed rule not found.' using errcode = 'P0002';
  end if;

  update public.user_rewards
  set relief_tokens = relief_tokens - 1
  where user_id = p_user_id
  returning * into v_rewards;

  update public.owed_rules
  set
    status = 'token_relieved',
    dismiss_reason = 'Relieved with 1 relief token',
    resolved_at = now()
  where id = v_owed.id and user_id = p_user_id
  returning * into v_owed;

  return jsonb_build_object(
    'owed_rule', to_jsonb(v_owed),
    'rewards', to_jsonb(v_rewards)
  );
end;
$$;

create or replace function public.update_reward_preferences(
  p_user_id uuid,
  p_pen_color text,
  p_paper_style text,
  p_sticker text default null
)
returns public.user_rewards
language plpgsql
as $$
declare
  v_rewards public.user_rewards;
begin
  if p_user_id is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;

  v_rewards := public.sync_user_rewards(p_user_id);

  if p_pen_color <> 'classic-blue' and v_rewards.max_kept_ever < 10 then
    raise exception 'Pen colors unlock at 10 kept check-ins.' using errcode = '42501';
  end if;
  if p_paper_style <> 'cream-lined' and v_rewards.max_kept_ever < 30 then
    raise exception 'Paper styles unlock at 30 kept check-ins.' using errcode = '42501';
  end if;
  if p_sticker is not null and v_rewards.max_kept_ever < 100 then
    raise exception 'Stickers unlock at 100 kept check-ins.' using errcode = '42501';
  end if;

  update public.user_rewards
  set
    selected_pen_color = p_pen_color,
    selected_paper_style = p_paper_style,
    selected_sticker = p_sticker
  where user_id = p_user_id
  returning * into v_rewards;

  return v_rewards;
end;
$$;

revoke all on function public.get_rule_version_for_date(uuid, uuid, date) from public, anon, authenticated;
revoke all on function public.sync_user_rewards(uuid) from public, anon, authenticated;
revoke all on function public.create_rule_with_version(uuid, text, smallint, text) from public, anon, authenticated;
revoke all on function public.schedule_rule_change(uuid, uuid, text, text, smallint, text, text) from public, anon, authenticated;
revoke all on function public.record_checkin(uuid, uuid, date, text, text, text) from public, anon, authenticated;
revoke all on function public.record_skip_checkin(uuid, uuid, date, text, text, text, text, text, boolean, text, timestamptz, text) from public, anon, authenticated;
revoke all on function public.mark_declined_skips_seen(uuid, uuid[]) from public, anon, authenticated;
revoke all on function public.expire_stale_pending_skips(uuid, text) from public, anon, authenticated;
revoke all on function public.fulfill_owed_rule(uuid, uuid, text, text) from public, anon, authenticated;
revoke all on function public.dismiss_owed_rule(uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.use_relief_token(uuid, uuid) from public, anon, authenticated;
revoke all on function public.update_reward_preferences(uuid, text, text, text) from public, anon, authenticated;

grant execute on function public.get_rule_version_for_date(uuid, uuid, date) to service_role;
grant execute on function public.sync_user_rewards(uuid) to service_role;
grant execute on function public.create_rule_with_version(uuid, text, smallint, text) to service_role;
grant execute on function public.schedule_rule_change(uuid, uuid, text, text, smallint, text, text) to service_role;
grant execute on function public.record_checkin(uuid, uuid, date, text, text, text) to service_role;
grant execute on function public.record_skip_checkin(uuid, uuid, date, text, text, text, text, text, boolean, text, timestamptz, text) to service_role;
grant execute on function public.mark_declined_skips_seen(uuid, uuid[]) to service_role;
grant execute on function public.expire_stale_pending_skips(uuid, text) to service_role;
grant execute on function public.fulfill_owed_rule(uuid, uuid, text, text) to service_role;
grant execute on function public.dismiss_owed_rule(uuid, uuid, text) to service_role;
grant execute on function public.use_relief_token(uuid, uuid) to service_role;
grant execute on function public.update_reward_preferences(uuid, text, text, text) to service_role;
