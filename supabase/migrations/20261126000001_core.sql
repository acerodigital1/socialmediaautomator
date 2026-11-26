-- Social Autopilot: core schema (types, tables, triggers, indexes)
-- Brief §5.1. All timestamps are timestamptz. RLS is enabled in 20261126000002_rls.sql.

-- ---------------------------------------------------------------------------
-- Enums
-- ---------------------------------------------------------------------------
create type public.post_status as enum (
  'queued', 'generating', 'pending_approval', 'publishing', 'posted', 'scrapped', 'failed'
);
create type public.post_layout as enum ('A', 'B');
create type public.member_role as enum ('admin', 'approver');
create type public.nudge_audience as enum ('approvers', 'techs', 'both');
create type public.platform as enum ('facebook', 'instagram', 'gbp');
create type public.push_platform as enum ('ios', 'android', 'desktop');

-- ---------------------------------------------------------------------------
-- updated_at trigger
-- ---------------------------------------------------------------------------
create or replace function public.tg_set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- clients
-- ---------------------------------------------------------------------------
create table public.clients (
  id                uuid primary key default gen_random_uuid(),
  slug              text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{0,39}$'),
  name              text not null check (length(trim(name)) > 0),
  active            boolean not null default true,
  timezone          text not null default 'America/Chicago',

  -- brand
  brand_primary     text not null default '#0B4F9C' check (brand_primary ~ '^#[0-9A-Fa-f]{6}$'),
  brand_secondary   text not null default '#F2A900' check (brand_secondary ~ '^#[0-9A-Fa-f]{6}$'),
  phone_display     text,
  website           text,
  logo_path         text,

  -- copy guidance (read by n8n)
  brand_voice       text,
  seo_keywords      text[] not null default '{}',
  base_hashtags     text[] not null default '{}',

  -- tech app options
  services          jsonb not null default '[]'::jsonb check (jsonb_typeof(services) = 'array'),
  cities            text[] not null default '{}',

  -- platform switches
  post_to_fb        boolean not null default true,
  post_to_ig        boolean not null default true,
  gbp_enabled       boolean not null default false,

  -- workflow settings (§13)
  max_pending       integer not null default 3  check (max_pending between 1 and 50),
  reminder_hours    integer not null default 24 check (reminder_hours between 1 and 720),
  auto_scrap_hours  integer not null default 72 check (auto_scrap_hours between 1 and 2160),
  amber_days        integer not null default 3  check (amber_days >= 1),
  red_days          integer not null default 7  check (red_days >= 1),
  nudge_audience    public.nudge_audience not null default 'both',
  show_raw_photo    boolean not null default true,
  max_attempts      integer not null default 2  check (max_attempts between 1 and 5),

  -- templates (§9)
  template_a        jsonb,
  template_b        jsonb,

  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),

  constraint clients_amber_before_red check (amber_days <= red_days)
);

-- Reject unknown IANA time zones (a CHECK can't call now() AT TIME ZONE safely, so use a trigger).
create or replace function public.tg_clients_validate_timezone()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if not exists (select 1 from pg_catalog.pg_timezone_names where name = new.timezone) then
    raise exception 'invalid_timezone: %', new.timezone using errcode = '22023';
  end if;
  return new;
end;
$$;

create trigger clients_validate_timezone
  before insert or update of timezone on public.clients
  for each row execute function public.tg_clients_validate_timezone();

create trigger clients_updated_at
  before update on public.clients
  for each row execute function public.tg_set_updated_at();

-- ---------------------------------------------------------------------------
-- client_secrets  (service role only: RLS on, no policies, no grants)
-- ---------------------------------------------------------------------------
create table public.client_secrets (
  client_id         uuid primary key references public.clients(id) on delete cascade,
  fb_page_id        text,
  ig_user_id        text,
  meta_page_token   text,
  meta_verified_at  timestamptz,
  meta_page_name    text,
  ig_username       text,
  -- bcrypt hash of the team PIN. Lives here (not on clients) so approvers can't read it.
  tech_pin_hash     text,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

create trigger client_secrets_updated_at
  before update on public.client_secrets
  for each row execute function public.tg_set_updated_at();

-- ---------------------------------------------------------------------------
-- members
-- ---------------------------------------------------------------------------
create table public.members (
  id                     uuid primary key default gen_random_uuid(),
  user_id                uuid not null references auth.users(id) on delete cascade,
  client_id              uuid references public.clients(id) on delete cascade,
  role                   public.member_role not null,
  display_name           text,
  email                  text,
  notify_email_fallback  boolean not null default true,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now(),

  -- A null client_id means "platform admin" (Acero Digital staff).
  constraint members_null_client_is_admin check (client_id is not null or role = 'admin'),
  constraint members_user_client_unique unique nulls not distinct (user_id, client_id)
);

create index members_client_idx on public.members (client_id);

create trigger members_updated_at
  before update on public.members
  for each row execute function public.tg_set_updated_at();

-- ---------------------------------------------------------------------------
-- techs
-- ---------------------------------------------------------------------------
create table public.techs (
  id          uuid primary key default gen_random_uuid(),
  client_id   uuid not null references public.clients(id) on delete cascade,
  name        text not null check (length(trim(name)) between 1 and 80),
  active      boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create unique index techs_client_name_unique on public.techs (client_id, lower(name));

create trigger techs_updated_at
  before update on public.techs
  for each row execute function public.tg_set_updated_at();

-- ---------------------------------------------------------------------------
-- posts
-- ---------------------------------------------------------------------------
create table public.posts (
  id                   uuid primary key default gen_random_uuid(),
  client_id            uuid not null references public.clients(id) on delete cascade,
  tech_id              uuid references public.techs(id) on delete set null,
  tech_name            text,

  service_label        text not null,
  service_short        text not null,
  city                 text not null,

  photo_path           text not null,

  status               public.post_status not null default 'queued',
  attempt              integer not null default 0 check (attempt >= 0),
  layout               public.post_layout not null default 'A',

  -- copy (written by n8n)
  headline             text,
  badge                text,
  caption              text,
  hashtags             text,
  alt_text             text,

  -- design
  design_path          text,
  design_url           text,
  design_rendered_at   timestamptz,

  -- decisions
  reject_note          text,
  history              jsonb not null default '[]'::jsonb check (jsonb_typeof(history) = 'array'),

  -- publishing results
  fb_post_id           text,
  ig_media_id          text,
  fb_permalink         text,
  ig_permalink         text,
  published_at         timestamptz,

  error                text,

  -- sweeper flags (§11.4)
  gen_started_at       timestamptz,
  publish_started_at   timestamptz,
  pending_since        timestamptz,
  reminded_at          timestamptz,

  decided_by           uuid references auth.users(id) on delete set null,
  decided_at           timestamptz,

  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);

create index posts_client_status_created_idx on public.posts (client_id, status, created_at);
create index posts_tech_created_idx on public.posts (tech_id, created_at desc);
create index posts_status_idx on public.posts (status);

create trigger posts_updated_at
  before update on public.posts
  for each row execute function public.tg_set_updated_at();

-- ---------------------------------------------------------------------------
-- post_events (append-only audit log)
-- post_id is nullable so client-level events (e.g. dispatch_failed for sync_platforms) can be logged.
-- ---------------------------------------------------------------------------
create table public.post_events (
  id          uuid primary key default gen_random_uuid(),
  -- Monotonic order for timelines (timestamps can tie within one transaction).
  seq         bigint generated always as identity,
  post_id     uuid references public.posts(id) on delete cascade,
  client_id   uuid not null references public.clients(id) on delete cascade,
  type        text not null check (type ~ '^[a-z_]{2,40}$'),
  actor       text not null check (actor ~ '^(tech:[0-9a-f-]{36}|user:[0-9a-f-]{36}|n8n|system|mock)$'),
  data        jsonb not null default '{}'::jsonb,
  -- clock_timestamp(), not now(): several events are often written in one transaction and
  -- the timeline must keep their order.
  created_at  timestamptz not null default clock_timestamp()
);

create index post_events_post_idx on public.post_events (post_id, seq);
create index post_events_client_idx on public.post_events (client_id, created_at desc);

create or replace function public.tg_post_events_append_only()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'post_events is append-only' using errcode = '42501';
end;
$$;

create trigger post_events_no_update
  before update on public.post_events
  for each row execute function public.tg_post_events_append_only();

-- ---------------------------------------------------------------------------
-- push_subscriptions
-- ---------------------------------------------------------------------------
create table public.push_subscriptions (
  id               uuid primary key default gen_random_uuid(),
  client_id        uuid not null references public.clients(id) on delete cascade,
  user_id          uuid references auth.users(id) on delete cascade,
  tech_id          uuid references public.techs(id) on delete cascade,
  endpoint         text not null unique,
  p256dh           text not null,
  auth             text not null,
  user_agent       text,
  platform         public.push_platform,
  created_at       timestamptz not null default now(),
  last_success_at  timestamptz,
  failed_count     integer not null default 0,

  constraint push_subscriptions_owner check (user_id is not null or tech_id is not null)
);

create index push_subscriptions_client_idx on public.push_subscriptions (client_id);
create index push_subscriptions_user_idx on public.push_subscriptions (user_id);
create index push_subscriptions_tech_idx on public.push_subscriptions (tech_id);

-- ---------------------------------------------------------------------------
-- platform_status (written by n8n, read by the app)
-- ---------------------------------------------------------------------------
create table public.platform_status (
  client_id      uuid not null references public.clients(id) on delete cascade,
  platform       public.platform not null,
  last_post_at   timestamptz,
  last_post_url  text,
  checked_at     timestamptz,
  source         text check (source in ('api', 'app')),
  error          text,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  primary key (client_id, platform)
);

create trigger platform_status_updated_at
  before update on public.platform_status
  for each row execute function public.tg_set_updated_at();

-- ---------------------------------------------------------------------------
-- template_history (§9.5: previous template JSON on every save)
-- ---------------------------------------------------------------------------
create table public.template_history (
  id          uuid primary key default gen_random_uuid(),
  client_id   uuid not null references public.clients(id) on delete cascade,
  layout      public.post_layout not null,
  template    jsonb not null,
  saved_by    uuid references auth.users(id) on delete set null,
  created_at  timestamptz not null default now()
);

create index template_history_client_idx on public.template_history (client_id, layout, created_at desc);

-- ---------------------------------------------------------------------------
-- rate_limits (fixed-window counters; works across serverless instances)
-- ---------------------------------------------------------------------------
create table public.rate_limits (
  key           text primary key,
  window_start  timestamptz not null,
  count         integer not null
);
