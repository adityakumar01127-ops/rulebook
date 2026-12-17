-- Rule Book v2 complete schema, strict server-only write permissions, RLS, and atomic RPCs
-- Run this script in your Supabase SQL Editor for fresh installations.
-- For upgrading an existing v1 database, run supabase/migration_v2.sql instead.

create extension if not exists pgcrypto;

-- 1. TABLES -----------------------------------------------------------------

create table if not exists public.rules (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  title text not null check (char_length(trim(title)) between 1 and 200),
  difficulty smallint not null check (difficulty between 1 and 5),
  is_active boolean not null default true,
  status text not null default 'active' check (status in ('active', 'paused', 'retired', 'completed')),
  rule_type text not null default 'original' check (rule_type in ('original', 'penalty')),
  penalty_target_days smallint check (penalty_target_days is null or penalty_target_days between 1 and 30),
  penalty_completed_at timestamptz,
  penalty_review_due_date date,
  paused_at timestamptz,
  retired_at timestamptz,
  retire_reason text check (retire_reason is null or char_length(retire_reason) <= 300),
  stopped_for_safety boolean not null default false,
  reminder_enabled boolean not null default false,
  reminder_time text check (reminder_time is null or reminder_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists rules_user_active_idx
  on public.rules (user_id, is_active, created_at desc);

create table if not exists public.rule_versions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  rule_id uuid not null references public.rules(id) on delete cascade,
  title text not null check (char_length(trim(title)) between 1 and 200),
  difficulty smallint not null check (difficulty between 1 and 5),
  status text not null default 'active' check (status in ('active', 'paused', 'retired', 'completed')),
  effective_from date not null,
  change_reason text check (change_reason is null or char_length(change_reason) <= 300),
  created_at timestamptz not null default now()
);

create index if not exists rule_versions_rule_effective_idx
  on public.rule_versions (rule_id, effective_from desc, created_at desc);

create table if not exists public.checkins (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  rule_id uuid not null references public.rules(id) on delete cascade,
  checkin_date date not null,
  status text not null check (status in ('done', 'missed', 'skipped', 'pending_skip')),
  note text check (note is null or char_length(note) <= 500),
  skip_reason text check (skip_reason is null or char_length(skip_reason) <= 300),
  skip_category text check (skip_category is null or char_length(skip_category) <= 80),
  skip_verdict text check (skip_verdict is null or skip_verdict in ('approved', 'declined', 'pending', 'overridden', 'danger_approved')),
  skip_reply text check (skip_reply is null or char_length(skip_reply) <= 800),
  declined_seen_at timestamptz,
  is_honest_override boolean not null default false,
  override_note text check (override_note is null or char_length(override_note) <= 500),
  rule_title_snapshot text check (rule_title_snapshot is null or char_length(rule_title_snapshot) <= 200),
  rule_difficulty_snapshot smallint check (rule_difficulty_snapshot is null or rule_difficulty_snapshot between 1 and 5),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint checkins_rule_date_unique unique (rule_id, checkin_date)
);

create index if not exists checkins_user_date_idx
  on public.checkins (user_id, checkin_date desc);

create table if not exists public.owed_rules (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  source_rule_id uuid not null references public.rules(id) on delete cascade,
  checkin_id uuid not null unique references public.checkins(id) on delete cascade,
  difficulty smallint not null check (difficulty between 1 and 5),
  status text not null default 'open' check (status in ('open', 'fulfilled', 'dismissed', 'token_relieved')),
  fulfilled_by_rule_id uuid references public.rules(id) on delete set null,
  dismiss_source text check (dismiss_source is null or dismiss_source in ('user', 'corrected_done', 'skip_approved', 'pending_skip', 'safety_stop')),
  dismiss_reason text check (dismiss_reason is null or char_length(dismiss_reason) <= 300),
  created_at timestamptz not null default now(),
  resolved_at timestamptz
);

create index if not exists owed_rules_user_status_idx
  on public.owed_rules (user_id, status, created_at desc);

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

create table if not exists public.chat_messages (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  role text not null check (role in ('user', 'assistant')),
  content text not null check (char_length(trim(content)) between 1 and 4000),
  created_at timestamptz not null default now()
);

create index if not exists chat_messages_user_created_idx
  on public.chat_messages (user_id, created_at desc);

create table if not exists public.reminder_settings (
  user_id uuid primary key references auth.users(id) on delete cascade,
  enabled boolean not null default false,
  tone text not null default 'gentle' check (tone in ('gentle', 'challenge')),
  show_rule_on_lock_screen boolean not null default false,
  quiet_hours_enabled boolean not null default false,
  quiet_start text not null default '22:00' check (quiet_start ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  quiet_end text not null default '07:00' check (quiet_end ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  timezone text not null default 'UTC' check (char_length(timezone) between 1 and 80),
  updated_at timestamptz not null default now()
);

create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  endpoint text not null unique check (char_length(trim(endpoint)) between 10 and 2048),
  p256dh text not null check (char_length(trim(p256dh)) between 10 and 512),
  auth text not null check (char_length(trim(auth)) between 8 and 256),
  user_agent text check (user_agent is null or char_length(user_agent) <= 300),
  is_active boolean not null default true,
  last_error text check (last_error is null or char_length(last_error) <= 300),
  last_used_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists push_subscriptions_user_active_idx
  on public.push_subscriptions (user_id, is_active);

create table if not exists public.reminder_deliveries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  delivery_date date not null,
  notification_seq smallint not null check (notification_seq between 1 and 3),
  rule_ids uuid[] not null check (cardinality(rule_ids) >= 1),
  tone text not null check (tone in ('gentle', 'challenge')),
  message_key text not null check (char_length(trim(message_key)) between 1 and 80),
  message_text text not null check (char_length(message_text) between 1 and 59),
  sent_at timestamptz not null default now(),
  constraint reminder_deliveries_user_day_seq_unique unique (user_id, delivery_date, notification_seq)
);

create index if not exists reminder_deliveries_user_date_idx
  on public.reminder_deliveries (user_id, delivery_date desc, sent_at desc);

create table if not exists public.reminder_rule_logs (
  rule_id uuid not null references public.rules(id) on delete cascade,
  delivery_date date not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  delivery_id uuid not null references public.reminder_deliveries(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (rule_id, delivery_date)
);

create index if not exists reminder_rule_logs_user_date_idx
  on public.reminder_rule_logs (user_id, delivery_date desc);

-- 2. TRIGGERS & SAME-DAY / 7-DAY APPEAL GUARD ------------------------------

create or replace function public.touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists rules_touch_updated_at on public.rules;
create trigger rules_touch_updated_at
  before update on public.rules
  for each row execute function public.touch_updated_at();

drop trigger if exists checkins_touch_updated_at on public.checkins;
create trigger checkins_touch_updated_at
  before update on public.checkins
  for each row execute function public.touch_updated_at();

drop trigger if exists user_rewards_touch_updated_at on public.user_rewards;
create trigger user_rewards_touch_updated_at
  before update on public.user_rewards
  for each row execute function public.touch_updated_at();

create or replace function public.resolve_valid_timezone(p_tz text)
returns text
language plpgsql
stable
as $$
declare
  v_candidate text;
  v_valid text;
begin
  v_candidate := nullif(trim(p_tz), '');
  if v_candidate is not null then
    select name into v_valid from pg_timezone_names where name = v_candidate limit 1;
    if v_valid is not null then
      return v_valid;
    end if;
  end if;

  v_candidate := nullif(trim(current_setting('app.user_timezone', true)), '');
  if v_candidate is not null then
    select name into v_valid from pg_timezone_names where name = v_candidate limit 1;
    if v_valid is not null then
      return v_valid;
    end if;
  end if;

  v_candidate := nullif(trim(auth.jwt() -> 'user_metadata' ->> 'timezone'), '');
  if v_candidate is not null then
    select name into v_valid from pg_timezone_names where name = v_candidate limit 1;
    if v_valid is not null then
      return v_valid;
    end if;
  end if;

  return 'UTC';
end;
$$;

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

  -- Same-day inserts & edits are always allowed
  if new.checkin_date = v_today then
    if tg_op = 'UPDATE' and old.checkin_date <> v_today then
      raise exception 'Check-in date cannot be changed.' using errcode = '42501';
    end if;
    return new;
  end if;

  -- Past-day edits are strictly limited to skip/appeal workflows on existing misses or pending skips
  if tg_op = 'UPDATE' and old.checkin_date = new.checkin_date then
    -- Within 7-day appeal window: only missed or pending_skip can appeal into skipped, pending_skip, or missed
    if old.checkin_date between (v_today - 7) and (v_today - 1)
       and old.status in ('missed', 'pending_skip')
       and new.status in ('skipped', 'pending_skip', 'missed') then
      return new;
    end if;

    -- Older than 7 days: only unresolved pending_skip may finalize to missed or honest override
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

drop trigger if exists reminder_settings_touch_updated_at on public.reminder_settings;
create trigger reminder_settings_touch_updated_at
  before update on public.reminder_settings
  for each row execute function public.touch_updated_at();

drop trigger if exists push_subscriptions_touch_updated_at on public.push_subscriptions;
create trigger push_subscriptions_touch_updated_at
  before update on public.push_subscriptions
  for each row execute function public.touch_updated_at();

-- 3. ROW LEVEL SECURITY (BROWSER GETS SELECT ONLY) -------------------------

alter table public.rules enable row level security;
alter table public.rule_versions enable row level security;
alter table public.checkins enable row level security;
alter table public.owed_rules enable row level security;
alter table public.user_rewards enable row level security;
alter table public.chat_messages enable row level security;
alter table public.reminder_settings enable row level security;
alter table public.push_subscriptions enable row level security;
alter table public.reminder_deliveries enable row level security;
alter table public.reminder_rule_logs enable row level security;

-- rules: browser SELECT own only
drop policy if exists "rules_select_own" on public.rules;
drop policy if exists "rules_insert_own" on public.rules;
drop policy if exists "rules_update_own" on public.rules;
create policy "rules_select_own"
  on public.rules for select
  using (auth.uid() = user_id);

-- rule_versions: browser SELECT own + linked rule belongs to user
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

-- checkins: browser SELECT own + linked rule belongs to user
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

-- owed_rules: browser SELECT own + linked source_rule_id & checkin_id belong to user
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

-- user_rewards: browser SELECT own only
drop policy if exists "user_rewards_select_own" on public.user_rewards;
create policy "user_rewards_select_own"
  on public.user_rewards for select
  using (auth.uid() = user_id);

-- chat_messages: browser SELECT own only
drop policy if exists "chat_messages_select_own" on public.chat_messages;
drop policy if exists "chat_messages_insert_own" on public.chat_messages;
drop policy if exists "chat_messages_delete_own" on public.chat_messages;
create policy "chat_messages_select_own"
  on public.chat_messages for select
  using (auth.uid() = user_id);

drop policy if exists "reminder_settings_select_own" on public.reminder_settings;
create policy "reminder_settings_select_own"
  on public.reminder_settings for select
  using (auth.uid() = user_id);

drop policy if exists "push_subscriptions_select_own" on public.push_subscriptions;
create policy "push_subscriptions_select_own"
  on public.push_subscriptions for select
  using (auth.uid() = user_id);

drop policy if exists "reminder_deliveries_select_own" on public.reminder_deliveries;
create policy "reminder_deliveries_select_own"
  on public.reminder_deliveries for select
  using (auth.uid() = user_id);

drop policy if exists "reminder_rule_logs_select_own" on public.reminder_rule_logs;
create policy "reminder_rule_logs_select_own"
  on public.reminder_rule_logs for select
  using (
    auth.uid() = user_id
    and exists (
      select 1 from public.rules r
      where r.id = rule_id and r.user_id = auth.uid()
    )
    and exists (
      select 1 from public.reminder_deliveries d
      where d.id = delivery_id and d.user_id = auth.uid()
    )
  );

-- Lock down browser privileges: SELECT-only for authenticated, zero direct writes
revoke all on public.rules from public, anon, authenticated;
revoke all on public.rule_versions from public, anon, authenticated;
revoke all on public.checkins from public, anon, authenticated;
revoke all on public.owed_rules from public, anon, authenticated;
revoke all on public.user_rewards from public, anon, authenticated;
revoke all on public.chat_messages from public, anon, authenticated;
revoke all on public.reminder_settings from public, anon, authenticated;
revoke all on public.push_subscriptions from public, anon, authenticated;
revoke all on public.reminder_deliveries from public, anon, authenticated;
revoke all on public.reminder_rule_logs from public, anon, authenticated;

grant usage on schema public to authenticated, service_role;
grant select on public.rules to authenticated;
grant select on public.rule_versions to authenticated;
grant select on public.checkins to authenticated;
grant select on public.owed_rules to authenticated;
grant select on public.user_rewards to authenticated;
grant select on public.chat_messages to authenticated;
grant select on public.reminder_settings to authenticated;
grant select on public.push_subscriptions to authenticated;
grant select on public.reminder_deliveries to authenticated;
grant select on public.reminder_rule_logs to authenticated;

grant all on public.rules to service_role;
grant all on public.rule_versions to service_role;
grant all on public.checkins to service_role;
grant all on public.owed_rules to service_role;
grant all on public.user_rewards to service_role;
grant all on public.chat_messages to service_role;
grant all on public.reminder_settings to service_role;
grant all on public.push_subscriptions to service_role;
grant all on public.reminder_deliveries to service_role;
grant all on public.reminder_rule_logs to service_role;

-- 4. TRUSTED SERVER-ONLY ATOMIC RPC FUNCTIONS -------------------------------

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

  -- Distinct kept (rule_id, checkin_date) count; skipped check-ins neither add nor reset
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
    -- Immediate stop today + mark open owed rules dismissed (never hard-deleted)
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

    -- Restore retired rule effective immediately today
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

  -- Normal edit, pause, resume, or retire applies starting tomorrow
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

  if p_status = 'missed' and v_rule.rule_type = 'original' then
    -- Create 1 owed rule or reopen an auto-dismissed row (never duplicate)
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
      -- Older than 7 days: only unresolved pending_skip may finalize to missed or honest override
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

  if p_status = 'missed' and v_rule.rule_type = 'original' then
    -- Accepting miss (or expired declined skip) ensures owed rule is open (or reopened)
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
        -- Keep the fulfilled replacement rule active unless user chooses to retire it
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

  v_effective_date := case when v_has_today_checkin then v_today + 1 else v_today end;

  delete from public.rule_versions
  where user_id = p_user_id
    and rule_id = p_rule_id
    and effective_from >= v_effective_date;

  insert into public.rule_versions (
    user_id, rule_id, title, difficulty, status, effective_from, change_reason
  )
  values (
    p_user_id, p_rule_id, v_clean_title, v_target_diff, 'active', v_effective_date, 'Shrunk after 7-day penalty review'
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

-- Revoke RPC execution from browser roles; allow ONLY service_role
revoke all on function public.get_rule_version_for_date(uuid, uuid, date) from public, anon, authenticated;
revoke all on function public.sync_user_rewards(uuid) from public, anon, authenticated;
revoke all on function public.create_rule_with_version(uuid, text, smallint, text) from public, anon, authenticated;
revoke all on function public.schedule_rule_change(uuid, uuid, text, text, smallint, text, text) from public, anon, authenticated;
revoke all on function public.review_penalty_rule(uuid, uuid, text, text, smallint, text) from public, anon, authenticated;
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
grant execute on function public.review_penalty_rule(uuid, uuid, text, text, smallint, text) to service_role;
grant execute on function public.record_checkin(uuid, uuid, date, text, text, text) to service_role;
grant execute on function public.record_skip_checkin(uuid, uuid, date, text, text, text, text, text, boolean, text, timestamptz, text) to service_role;
grant execute on function public.mark_declined_skips_seen(uuid, uuid[]) to service_role;
grant execute on function public.expire_stale_pending_skips(uuid, text) to service_role;
grant execute on function public.fulfill_owed_rule(uuid, uuid, text, text) to service_role;
grant execute on function public.dismiss_owed_rule(uuid, uuid, text) to service_role;
grant execute on function public.use_relief_token(uuid, uuid) to service_role;
grant execute on function public.update_reward_preferences(uuid, text, text, text) to service_role;

create or replace function public.upsert_reminder_settings(
  p_user_id uuid,
  p_enabled boolean,
  p_tone text,
  p_show_rule_on_lock_screen boolean,
  p_quiet_hours_enabled boolean,
  p_quiet_start text,
  p_quiet_end text,
  p_timezone text default null
)
returns public.reminder_settings
language plpgsql
as $$
declare
  v_tz text;
  v_row public.reminder_settings;
begin
  if p_user_id is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;
  if p_tone not in ('gentle', 'challenge') then
    raise exception 'Invalid reminder tone.' using errcode = '22023';
  end if;
  if coalesce(p_quiet_start, '') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
     or coalesce(p_quiet_end, '') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then
    raise exception 'Quiet hours must use 24-hour HH:MM format.' using errcode = '22023';
  end if;
  v_tz := public.resolve_valid_timezone(p_timezone);

  insert into public.reminder_settings (
    user_id, enabled, tone, show_rule_on_lock_screen,
    quiet_hours_enabled, quiet_start, quiet_end, timezone
  )
  values (
    p_user_id, coalesce(p_enabled, false), p_tone, coalesce(p_show_rule_on_lock_screen, false),
    coalesce(p_quiet_hours_enabled, false), p_quiet_start, p_quiet_end, v_tz
  )
  on conflict (user_id) do update set
    enabled = excluded.enabled,
    tone = excluded.tone,
    show_rule_on_lock_screen = excluded.show_rule_on_lock_screen,
    quiet_hours_enabled = excluded.quiet_hours_enabled,
    quiet_start = excluded.quiet_start,
    quiet_end = excluded.quiet_end,
    timezone = excluded.timezone
  returning * into v_row;

  return v_row;
end;
$$;

create or replace function public.set_rule_reminder(
  p_user_id uuid,
  p_rule_id uuid,
  p_enabled boolean,
  p_reminder_time text default null,
  p_timezone text default null
)
returns public.rules
language plpgsql
as $$
declare
  v_rule public.rules;
  v_tz text;
  v_today date;
  v_ver public.rule_versions;
  v_eff_status text;
  v_clean_time text;
begin
  if p_user_id is null then
    raise exception 'Authentication required.' using errcode = '42501';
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

  v_ver := public.get_rule_version_for_date(p_user_id, p_rule_id, v_today);
  v_eff_status := coalesce(v_ver.status, v_rule.status);

  if coalesce(p_enabled, false) and v_eff_status <> 'active' then
    raise exception 'Paused, retired, or completed rules cannot have active reminders.'
      using errcode = '22023';
  end if;

  v_clean_time := nullif(trim(coalesce(p_reminder_time, '')), '');
  if v_clean_time is not null and v_clean_time !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then
    raise exception 'Reminder time must use 24-hour HH:MM format.' using errcode = '22023';
  end if;
  if coalesce(p_enabled, false) and v_clean_time is null then
    raise exception 'Choose a reminder time in HH:MM format.' using errcode = '22023';
  end if;

  update public.rules
  set
    reminder_enabled = coalesce(p_enabled, false),
    reminder_time = coalesce(v_clean_time, reminder_time)
  where id = p_rule_id and user_id = p_user_id
  returning * into v_rule;

  if p_timezone is not null then
    insert into public.reminder_settings (user_id, timezone)
    values (p_user_id, v_tz)
    on conflict (user_id) do update set timezone = excluded.timezone;
  end if;

  return v_rule;
end;
$$;

create or replace function public.save_push_subscription(
  p_user_id uuid,
  p_endpoint text,
  p_p256dh text,
  p_auth text,
  p_user_agent text default null
)
returns public.push_subscriptions
language plpgsql
as $$
declare
  v_row public.push_subscriptions;
begin
  if p_user_id is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;

  insert into public.push_subscriptions (
    user_id, endpoint, p256dh, auth, user_agent, is_active, last_error
  )
  values (
    p_user_id, trim(p_endpoint), trim(p_p256dh), trim(p_auth),
    left(nullif(trim(coalesce(p_user_agent, '')), ''), 300), true, null
  )
  on conflict (endpoint) do update set
    user_id = excluded.user_id,
    p256dh = excluded.p256dh,
    auth = excluded.auth,
    user_agent = excluded.user_agent,
    is_active = true,
    last_error = null
  returning * into v_row;

  return v_row;
end;
$$;

create or replace function public.remove_push_subscription(
  p_user_id uuid,
  p_endpoint text
)
returns boolean
language plpgsql
as $$
declare
  v_deleted integer := 0;
begin
  if p_user_id is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;

  delete from public.push_subscriptions
  where user_id = p_user_id and endpoint = trim(coalesce(p_endpoint, ''));

  get diagnostics v_deleted = row_count;
  return v_deleted > 0;
end;
$$;

create or replace function public.deactivate_push_subscription(
  p_endpoint text,
  p_error text default null
)
returns void
language plpgsql
as $$
begin
  update public.push_subscriptions
  set
    is_active = false,
    last_error = left(nullif(trim(coalesce(p_error, '')), ''), 300)
  where endpoint = trim(coalesce(p_endpoint, ''));
end;
$$;

create or replace function public.get_due_reminder_candidates(
  p_now timestamptz default now()
)
returns jsonb
language plpgsql
as $$
declare
  v_setting public.reminder_settings;
  v_tz text;
  v_local_now timestamp;
  v_today date;
  v_yesterday date;
  v_now_min integer;
  v_qs_min integer;
  v_qe_min integer;
  v_sent_today integer;
  v_rule public.rules;
  v_ver public.rule_versions;
  v_eff_status text;
  v_eff_title text;
  v_eff_diff smallint;
  v_rem_min integer;
  v_diff_min integer;
  v_last_prior_status text;
  v_yesterday_skipped boolean;
  v_due_rules jsonb;
  v_subscriptions jsonb;
  v_yesterday_keys text[];
  v_today_keys text[];
  v_batches jsonb := '[]'::jsonb;
begin
  for v_setting in
    select s.*
    from public.reminder_settings s
    where s.enabled = true
      and exists (
        select 1 from public.push_subscriptions ps
        where ps.user_id = s.user_id and ps.is_active = true
      )
  loop
    v_tz := public.resolve_valid_timezone(v_setting.timezone);
    v_local_now := p_now at time zone v_tz;
    v_today := v_local_now::date;
    v_yesterday := v_today - 1;
    v_now_min := extract(hour from v_local_now)::integer * 60
               + extract(minute from v_local_now)::integer;

    if v_setting.quiet_hours_enabled then
      v_qs_min := split_part(v_setting.quiet_start, ':', 1)::integer * 60
                + split_part(v_setting.quiet_start, ':', 2)::integer;
      v_qe_min := split_part(v_setting.quiet_end, ':', 1)::integer * 60
                + split_part(v_setting.quiet_end, ':', 2)::integer;

      if v_qs_min < v_qe_min and v_now_min >= v_qs_min and v_now_min < v_qe_min then
        continue;
      end if;
      if v_qs_min > v_qe_min and (v_now_min >= v_qs_min or v_now_min < v_qe_min) then
        continue;
      end if;
    end if;

    select count(*)::integer into v_sent_today
    from public.reminder_deliveries d
    where d.user_id = v_setting.user_id and d.delivery_date = v_today;

    if v_sent_today >= 3 then
      continue;
    end if;

    select exists (
      select 1 from public.checkins c
      where c.user_id = v_setting.user_id
        and c.checkin_date = v_yesterday
        and c.status in ('skipped', 'pending_skip')
    ) into v_yesterday_skipped;

    v_due_rules := '[]'::jsonb;

    for v_rule in
      select r.*
      from public.rules r
      where r.user_id = v_setting.user_id
        and r.reminder_enabled = true
        and r.reminder_time is not null
      order by r.reminder_time asc, r.created_at asc
    loop
      v_ver := public.get_rule_version_for_date(v_setting.user_id, v_rule.id, v_today);
      v_eff_status := coalesce(v_ver.status, v_rule.status);
      v_eff_title := coalesce(v_ver.title, v_rule.title);
      v_eff_diff := coalesce(v_ver.difficulty, v_rule.difficulty);

      if v_eff_status <> 'active' then
        continue;
      end if;

      v_rem_min := split_part(v_rule.reminder_time, ':', 1)::integer * 60
                 + split_part(v_rule.reminder_time, ':', 2)::integer;
      v_diff_min := v_now_min - v_rem_min;
      if v_diff_min < 0 or v_diff_min > 30 then
        continue;
      end if;

      if exists (
        select 1 from public.checkins c
        where c.rule_id = v_rule.id and c.checkin_date = v_today
      ) then
        continue;
      end if;

      if exists (
        select 1 from public.reminder_rule_logs l
        where l.rule_id = v_rule.id and l.delivery_date = v_today
      ) then
        continue;
      end if;

      select c.status into v_last_prior_status
      from public.checkins c
      where c.rule_id = v_rule.id and c.checkin_date < v_today
      order by c.checkin_date desc
      limit 1;

      v_due_rules := v_due_rules || jsonb_build_array(
        jsonb_build_object(
          'id', v_rule.id,
          'title', v_eff_title,
          'difficulty', v_eff_diff,
          'rule_type', v_rule.rule_type,
          'reminder_time', v_rule.reminder_time,
          'after_skip', (
            v_yesterday_skipped
            or coalesce(v_last_prior_status in ('skipped', 'pending_skip'), false)
          )
        )
      );
    end loop;

    if jsonb_array_length(v_due_rules) = 0 then
      continue;
    end if;

    select coalesce(
      jsonb_agg(
        jsonb_build_object(
          'id', ps.id,
          'endpoint', ps.endpoint,
          'p256dh', ps.p256dh,
          'auth', ps.auth
        )
      ),
      '[]'::jsonb
    )
    into v_subscriptions
    from public.push_subscriptions ps
    where ps.user_id = v_setting.user_id and ps.is_active = true;

    select coalesce(array_agg(distinct d.message_key), '{}'::text[])
    into v_yesterday_keys
    from public.reminder_deliveries d
    where d.user_id = v_setting.user_id and d.delivery_date = v_yesterday;

    select coalesce(array_agg(distinct d.message_key), '{}'::text[])
    into v_today_keys
    from public.reminder_deliveries d
    where d.user_id = v_setting.user_id and d.delivery_date = v_today;

    v_batches := v_batches || jsonb_build_array(
      jsonb_build_object(
        'user_id', v_setting.user_id,
        'delivery_date', v_today,
        'timezone', v_tz,
        'tone', v_setting.tone,
        'show_rule_on_lock_screen', v_setting.show_rule_on_lock_screen,
        'sent_today', v_sent_today,
        'yesterday_message_keys', to_jsonb(v_yesterday_keys),
        'today_message_keys', to_jsonb(v_today_keys),
        'due_rules', v_due_rules,
        'subscriptions', v_subscriptions
      )
    );
  end loop;

  return v_batches;
end;
$$;

create or replace function public.claim_reminder_delivery(
  p_user_id uuid,
  p_delivery_date date,
  p_rule_ids uuid[],
  p_tone text,
  p_message_key text,
  p_message_text text
)
returns public.reminder_deliveries
language plpgsql
as $$
declare
  v_sent_today integer;
  v_delivery public.reminder_deliveries;
  v_clean_text text;
begin
  if p_user_id is null then
    raise exception 'User ID required.' using errcode = '42501';
  end if;
  if p_rule_ids is null or cardinality(p_rule_ids) = 0 then
    raise exception 'At least one rule ID is required.' using errcode = '22023';
  end if;
  if p_tone not in ('gentle', 'challenge') then
    raise exception 'Invalid reminder tone.' using errcode = '22023';
  end if;
  v_clean_text := trim(coalesce(p_message_text, ''));
  if char_length(v_clean_text) < 1 or char_length(v_clean_text) >= 60 then
    raise exception 'Reminder message must be between 1 and 59 characters.' using errcode = '22023';
  end if;

  perform 1 from public.reminder_settings
  where user_id = p_user_id
  for update;

  select count(*)::integer into v_sent_today
  from public.reminder_deliveries
  where user_id = p_user_id and delivery_date = p_delivery_date;

  if v_sent_today >= 3 then
    raise exception 'Daily reminder limit (3 notifications) already reached.'
      using errcode = '42501';
  end if;

  insert into public.reminder_deliveries (
    user_id, delivery_date, notification_seq, rule_ids, tone, message_key, message_text
  )
  values (
    p_user_id, p_delivery_date, (v_sent_today + 1)::smallint,
    p_rule_ids, p_tone, trim(p_message_key), v_clean_text
  )
  returning * into v_delivery;

  insert into public.reminder_rule_logs (rule_id, delivery_date, user_id, delivery_id)
  select rid, p_delivery_date, p_user_id, v_delivery.id
  from unnest(p_rule_ids) as rid;

  return v_delivery;
end;
$$;

revoke all on function public.upsert_reminder_settings(uuid, boolean, text, boolean, boolean, text, text, text) from public, anon, authenticated;
revoke all on function public.set_rule_reminder(uuid, uuid, boolean, text, text) from public, anon, authenticated;
revoke all on function public.save_push_subscription(uuid, text, text, text, text) from public, anon, authenticated;
revoke all on function public.remove_push_subscription(uuid, text) from public, anon, authenticated;
revoke all on function public.deactivate_push_subscription(text, text) from public, anon, authenticated;
revoke all on function public.get_due_reminder_candidates(timestamptz) from public, anon, authenticated;
revoke all on function public.claim_reminder_delivery(uuid, date, uuid[], text, text, text) from public, anon, authenticated;

grant execute on function public.upsert_reminder_settings(uuid, boolean, text, boolean, boolean, text, text, text) to service_role;
grant execute on function public.set_rule_reminder(uuid, uuid, boolean, text, text) to service_role;
grant execute on function public.save_push_subscription(uuid, text, text, text, text) to service_role;
grant execute on function public.remove_push_subscription(uuid, text) to service_role;
grant execute on function public.deactivate_push_subscription(text, text) to service_role;
grant execute on function public.get_due_reminder_candidates(timestamptz) to service_role;
grant execute on function public.claim_reminder_delivery(uuid, date, uuid[], text, text, text) to service_role;

create extension if not exists pg_cron;
create extension if not exists pg_net;

create or replace function public.trigger_reminder_dispatch()
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_url text;
  v_secret text;
  v_candidates jsonb;
begin
  if to_regclass('vault.decrypted_secrets') is null then
    return;
  end if;

  execute 'select decrypted_secret from vault.decrypted_secrets where name = $1 limit 1'
    into v_url
    using 'rulebook_dispatch_url';

  execute 'select decrypted_secret from vault.decrypted_secrets where name = $1 limit 1'
    into v_secret
    using 'rulebook_cron_secret';

  if coalesce(trim(v_url), '') = '' or coalesce(trim(v_secret), '') = '' then
    return;
  end if;

  v_candidates := public.get_due_reminder_candidates(now());
  if v_candidates is null or jsonb_array_length(v_candidates) = 0 then
    return;
  end if;

  perform net.http_post(
    url := trim(v_url),
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', trim(v_secret)
    ),
    body := jsonb_build_object('source', 'supabase_cron')
  );
end;
$$;

revoke all on function public.trigger_reminder_dispatch() from public, anon, authenticated;

do $$
begin
  perform cron.unschedule('rulebook-send-reminders');
exception
  when others then null;
end $$;

select cron.schedule(
  'rulebook-send-reminders',
  '* * * * *',
  'select public.trigger_reminder_dispatch();'
);
