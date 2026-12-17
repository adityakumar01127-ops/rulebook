-- Rule Book v4 migration: Optional Web Push Reminders & Supabase Cron
-- Run this in your Supabase SQL Editor AFTER testing on a copy/branch and backing up.
-- For fresh installations, supabase/schema.sql already includes these changes.

-- 1. PER-RULE REMINDER COLUMNS (OFF BY DEFAULT) -----------------------------

alter table public.rules
  add column if not exists reminder_enabled boolean not null default false,
  add column if not exists reminder_time text;

alter table public.rules
  drop constraint if exists rules_reminder_time_check;
alter table public.rules
  add constraint rules_reminder_time_check
  check (reminder_time is null or reminder_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$');

-- 2. REMINDER SETTINGS, SUBSCRIPTIONS & DELIVERY LOGS -----------------------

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

drop trigger if exists reminder_settings_touch_updated_at on public.reminder_settings;
create trigger reminder_settings_touch_updated_at
  before update on public.reminder_settings
  for each row execute function public.touch_updated_at();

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

drop trigger if exists push_subscriptions_touch_updated_at on public.push_subscriptions;
create trigger push_subscriptions_touch_updated_at
  before update on public.push_subscriptions
  for each row execute function public.touch_updated_at();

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

-- 3. ROW LEVEL SECURITY (BROWSER SELECT-ONLY) ------------------------------

alter table public.reminder_settings enable row level security;
alter table public.push_subscriptions enable row level security;
alter table public.reminder_deliveries enable row level security;
alter table public.reminder_rule_logs enable row level security;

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

revoke all on public.reminder_settings from public, anon, authenticated;
revoke all on public.push_subscriptions from public, anon, authenticated;
revoke all on public.reminder_deliveries from public, anon, authenticated;
revoke all on public.reminder_rule_logs from public, anon, authenticated;

grant select on public.reminder_settings to authenticated;
grant select on public.push_subscriptions to authenticated;
grant select on public.reminder_deliveries to authenticated;
grant select on public.reminder_rule_logs to authenticated;

grant all on public.reminder_settings to service_role;
grant all on public.push_subscriptions to service_role;
grant all on public.reminder_deliveries to service_role;
grant all on public.reminder_rule_logs to service_role;

-- 4. TRUSTED SERVER-ONLY REMINDER RPCS -------------------------------------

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
    user_id,
    enabled,
    tone,
    show_rule_on_lock_screen,
    quiet_hours_enabled,
    quiet_start,
    quiet_end,
    timezone
  )
  values (
    p_user_id,
    coalesce(p_enabled, false),
    p_tone,
    coalesce(p_show_rule_on_lock_screen, false),
    coalesce(p_quiet_hours_enabled, false),
    p_quiet_start,
    p_quiet_end,
    v_tz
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
    user_id,
    endpoint,
    p256dh,
    auth,
    user_agent,
    is_active,
    last_error
  )
  values (
    p_user_id,
    trim(p_endpoint),
    trim(p_p256dh),
    trim(p_auth),
    left(nullif(trim(coalesce(p_user_agent, '')), ''), 300),
    true,
    null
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
  where user_id = p_user_id
    and endpoint = trim(coalesce(p_endpoint, ''));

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

    -- Quiet hours check (supports overnight ranges like 22:00..07:00 and daytime ranges)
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

    -- Daily cap: at most 3 notifications per user per local day
    select count(*)::integer into v_sent_today
    from public.reminder_deliveries d
    where d.user_id = v_setting.user_id
      and d.delivery_date = v_today;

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

      -- Never remind paused, retired, or completed rules
      if v_eff_status <> 'active' then
        continue;
      end if;

      v_rem_min := split_part(v_rule.reminder_time, ':', 1)::integer * 60
                 + split_part(v_rule.reminder_time, ':', 2)::integer;
      v_diff_min := v_now_min - v_rem_min;

      -- Due window: from the chosen minute up to 30 minutes later
      if v_diff_min < 0 or v_diff_min > 30 then
        continue;
      end if;

      -- Only remind if rule is still NOT checked in today
      if exists (
        select 1 from public.checkins c
        where c.rule_id = v_rule.id and c.checkin_date = v_today
      ) then
        continue;
      end if;

      -- At most one reminder per rule per day
      if exists (
        select 1 from public.reminder_rule_logs l
        where l.rule_id = v_rule.id and l.delivery_date = v_today
      ) then
        continue;
      end if;

      select c.status into v_last_prior_status
      from public.checkins c
      where c.rule_id = v_rule.id
        and c.checkin_date < v_today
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
    where ps.user_id = v_setting.user_id
      and ps.is_active = true;

    select coalesce(array_agg(distinct d.message_key), '{}'::text[])
    into v_yesterday_keys
    from public.reminder_deliveries d
    where d.user_id = v_setting.user_id
      and d.delivery_date = v_yesterday;

    select coalesce(array_agg(distinct d.message_key), '{}'::text[])
    into v_today_keys
    from public.reminder_deliveries d
    where d.user_id = v_setting.user_id
      and d.delivery_date = v_today;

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

  -- Serialize concurrent dispatches for this user
  perform 1 from public.reminder_settings
  where user_id = p_user_id
  for update;

  select count(*)::integer into v_sent_today
  from public.reminder_deliveries
  where user_id = p_user_id
    and delivery_date = p_delivery_date;

  if v_sent_today >= 3 then
    raise exception 'Daily reminder limit (3 notifications) already reached.'
      using errcode = '42501';
  end if;

  insert into public.reminder_deliveries (
    user_id,
    delivery_date,
    notification_seq,
    rule_ids,
    tone,
    message_key,
    message_text
  )
  values (
    p_user_id,
    p_delivery_date,
    (v_sent_today + 1)::smallint,
    p_rule_ids,
    p_tone,
    trim(p_message_key),
    v_clean_text
  )
  returning * into v_delivery;

  insert into public.reminder_rule_logs (
    rule_id,
    delivery_date,
    user_id,
    delivery_id
  )
  select
    rid,
    p_delivery_date,
    p_user_id,
    v_delivery.id
  from unnest(p_rule_ids) as rid;

  return v_delivery;
end;
$$;

-- Revoke from browser roles; grant ONLY to service_role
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

-- 5. SUPABASE CRON (pg_cron + pg_net) -------------------------------------
-- Reads 'rulebook_dispatch_url' and 'rulebook_cron_secret' from Supabase Vault
-- (vault.decrypted_secrets) if configured, and skips HTTP calls when nothing is due.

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
