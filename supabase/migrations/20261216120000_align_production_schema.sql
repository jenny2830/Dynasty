-- ─────────────────────────────────────────────────────────────────────────────
-- Align production landlords schema with the application.
--
-- Idempotent. Safe to run more than once in the Supabase SQL editor
-- (Dashboard → SQL Editor → New query → paste this entire file).
--
-- What it does:
--   * Adds columns and signup_audit that the app already reads and writes.
--   * Allows plan = 'free' and makes that the default for NEW rows only.
--   * Leaves every existing plan value unchanged.
--   * Grandfathers current non-free rows that have no Stripe subscription
--     (the live accounts are plan = 'starter' with no subscription) so they
--     keep access. New signups are plan = 'free' and are not grandfathered.
--   * Stops authenticated users from updating billing, trial, and block fields.
--     The service role (Stripe webhook, signup, trial counter) is unchanged.
--
-- Apply this BEFORE deploying the application code that selects these columns.
-- ─────────────────────────────────────────────────────────────────────────────

-- ── Columns the app expects ──────────────────────────────────────────────────

alter table public.landlords
  add column if not exists theme_preference text default 'light-gold',
  add column if not exists text_thickness text default 'light',
  add column if not exists last_selected_property_id uuid,
  add column if not exists default_date_range text default 'month',
  add column if not exists notification_prefs jsonb
    default '{"email_reminders": true, "reminder_days_before": 5}'::jsonb,
  add column if not exists onboarding_completed boolean default false,
  add column if not exists sessions_used integer default 0,
  add column if not exists free_trial_started_at timestamptz,
  add column if not exists free_trial_expired boolean default false,
  add column if not exists signup_ip text,
  add column if not exists signup_fingerprint text,
  add column if not exists is_blocked boolean default false,
  add column if not exists billing_interval text,
  add column if not exists grandfathered boolean default false;

-- Backfill nulls on columns that should always have a value, then lock them.
update public.landlords set sessions_used = 0 where sessions_used is null;
update public.landlords set free_trial_expired = false where free_trial_expired is null;
update public.landlords set is_blocked = false where is_blocked is null;
update public.landlords set grandfathered = false where grandfathered is null;
update public.landlords set onboarding_completed = false where onboarding_completed is null;

alter table public.landlords alter column sessions_used set default 0;
alter table public.landlords alter column sessions_used set not null;
alter table public.landlords alter column free_trial_expired set default false;
alter table public.landlords alter column free_trial_expired set not null;
alter table public.landlords alter column is_blocked set default false;
alter table public.landlords alter column is_blocked set not null;
alter table public.landlords alter column grandfathered set default false;
alter table public.landlords alter column grandfathered set not null;
alter table public.landlords alter column onboarding_completed set default false;
alter table public.landlords alter column theme_preference set default 'light-gold';
alter table public.landlords alter column text_thickness set default 'light';
alter table public.landlords alter column default_date_range set default 'month';

-- Foreign key for the last-viewed property. Skipped when it already exists.
do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'landlords_last_selected_property_id_fkey'
      and conrelid = 'public.landlords'::regclass
  ) then
    alter table public.landlords
      add constraint landlords_last_selected_property_id_fkey
      foreign key (last_selected_property_id)
      references public.properties(id)
      on delete set null;
  end if;
end $$;

-- Replace check constraints so re-runs and the older unapplied migrations
-- (which only allowed dark/light, and did not allow plan = 'free') cannot
-- leave a narrower rule in place.
do $$
declare
  col text;
  r record;
begin
  foreach col in array array[
    'plan',
    'theme_preference',
    'text_thickness',
    'default_date_range',
    'billing_interval'
  ]
  loop
    for r in
      select con.conname
      from pg_constraint con
      join pg_class rel on rel.oid = con.conrelid
      join pg_namespace nsp on nsp.oid = rel.relnamespace
      where nsp.nspname = 'public'
        and rel.relname = 'landlords'
        and con.contype = 'c'
        and pg_get_constraintdef(con.oid) ~* ('\y' || col || '\y')
    loop
      execute format('alter table public.landlords drop constraint %I', r.conname);
    end loop;
  end loop;
end $$;

alter table public.landlords
  add constraint landlords_plan_check
  check (plan in ('free', 'starter', 'landlord', 'portfolio'));

alter table public.landlords
  add constraint landlords_theme_preference_check
  check (
    theme_preference is null
    or theme_preference in (
      'dark-gold', 'light-gold', 'dark-rose', 'light-rose', 'dark', 'light'
    )
  );

alter table public.landlords
  add constraint landlords_text_thickness_check
  check (
    text_thickness is null
    or text_thickness in ('light', 'regular', 'bold')
  );

alter table public.landlords
  add constraint landlords_default_date_range_check
  check (
    default_date_range is null
    or default_date_range in ('week', 'month', 'quarter', 'year')
  );

alter table public.landlords
  add constraint landlords_billing_interval_check
  check (billing_interval is null or billing_interval in ('month', 'year'));

-- New accounts start on the free trial. Existing rows keep their current plan.
alter table public.landlords alter column plan set default 'free';

-- Accounts that already exist with a non-free plan and no Stripe subscription
-- got that plan from the old default ('starter'), not from a payment.
-- Flag them once. Later free signups do not match, so re-running is safe.
-- A live subscription keeps access through stripe_subscription_id instead.
update public.landlords
set grandfathered = true
where grandfathered = false
  and stripe_subscription_id is null
  and plan is distinct from 'free';

comment on column public.landlords.grandfathered is
  'Complimentary access for accounts that existed before the free-plan default. Not granted to new signups.';
comment on column public.landlords.theme_preference is
  'UI theme id: dark-gold, light-gold, dark-rose, light-rose (legacy: dark, light).';
comment on column public.landlords.text_thickness is
  'Text weight preference: light, regular, or bold.';
comment on column public.landlords.sessions_used is
  'Free-trial sessions consumed. Writable by the service role only.';
comment on column public.landlords.free_trial_expired is
  'True once the free trial session allowance is used up.';
comment on column public.landlords.is_blocked is
  'Suspended account. Writable by the service role only.';
comment on column public.landlords.billing_interval is
  'Stripe billing interval for the membership: month or year.';

-- ── Signup abuse log ─────────────────────────────────────────────────────────

create table if not exists public.signup_audit (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  ip_address text,
  fingerprint text,
  user_agent text,
  created_at timestamptz not null default now()
);

create index if not exists signup_audit_ip_address_idx
  on public.signup_audit (ip_address)
  where ip_address is not null;

create index if not exists signup_audit_fingerprint_idx
  on public.signup_audit (fingerprint)
  where fingerprint is not null;

alter table public.signup_audit enable row level security;

-- No policies: anon and authenticated cannot read or write this table.
-- The service role bypasses RLS and is the only client the app uses here.
-- Each role is revoked on its own so a missing role cannot abort the script.
revoke all on table public.signup_audit from public;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on table public.signup_audit from anon';
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'revoke all on table public.signup_audit from authenticated';
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant all on table public.signup_audit to service_role';
  end if;
end $$;

-- ── Block self-service edits of billing and enforcement columns ──────────────
--
-- Column grants are the first line. The trigger remains if a later script
-- grants table-level UPDATE back to authenticated.
-- service_role (webhook, signup, trial increment) and sessions with no JWT
-- (SQL editor, migrations) may still change these columns.

revoke update on table public.landlords from public;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke update on table public.landlords from anon';
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'revoke update on table public.landlords from authenticated';
    execute $grant$
      grant update (
        full_name,
        email,
        phone,
        country,
        currency,
        theme_preference,
        text_thickness,
        last_selected_property_id,
        default_date_range,
        notification_prefs,
        onboarding_completed
      ) on table public.landlords to authenticated
    $grant$;
  end if;
end $$;

create or replace function public.protect_landlord_privileged_columns()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  jwt_role text := coalesce(auth.role(), '');
begin
  -- SQL editor / migrations have no JWT. The Stripe webhook and other
  -- server routes use the service role key.
  if jwt_role = '' or jwt_role in ('service_role', 'supabase_admin') then
    return new;
  end if;

  if tg_op = 'INSERT' then
    new.plan := 'free';
    new.stripe_customer_id := null;
    new.stripe_subscription_id := null;
    new.billing_interval := null;
    new.is_blocked := false;
    new.grandfathered := false;
    new.sessions_used := 0;
    new.free_trial_expired := false;
    new.free_trial_started_at := null;
    new.signup_ip := null;
    new.signup_fingerprint := null;
    return new;
  end if;

  if new.plan is distinct from old.plan
     or new.stripe_customer_id is distinct from old.stripe_customer_id
     or new.stripe_subscription_id is distinct from old.stripe_subscription_id
     or new.billing_interval is distinct from old.billing_interval
     or new.is_blocked is distinct from old.is_blocked
     or new.grandfathered is distinct from old.grandfathered
     or new.sessions_used is distinct from old.sessions_used
     or new.free_trial_expired is distinct from old.free_trial_expired
     or new.free_trial_started_at is distinct from old.free_trial_started_at
     or new.signup_ip is distinct from old.signup_ip
     or new.signup_fingerprint is distinct from old.signup_fingerprint
  then
    raise exception 'Not allowed to update protected account fields'
      using errcode = '42501';
  end if;

  return new;
end;
$$;

drop trigger if exists landlords_protect_privileged_columns on public.landlords;

create trigger landlords_protect_privileged_columns
  before insert or update on public.landlords
  for each row
  execute function public.protect_landlord_privileged_columns();
