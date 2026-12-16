-- Personal PIN per technician (DECISIONS D87). Replaces the shared team PIN.
-- Service role only: RLS on, no policies, no grants (like client_secrets).

create table public.tech_secrets (
  tech_id        uuid primary key references public.techs(id) on delete cascade,
  -- bcrypt hash of this technician's PIN.
  pin_hash       text not null,
  -- true while the technician still uses the old shared team PIN (copied over below).
  from_team_pin  boolean not null default false,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

create trigger tech_secrets_updated_at
  before update on public.tech_secrets
  for each row execute function public.tg_set_updated_at();

alter table public.tech_secrets enable row level security;
revoke all on public.tech_secrets from anon, authenticated;

-- Everyone keeps logging in with the PIN they know today (same hash, so open sessions stay valid)
-- until the office gives them a personal one.
insert into public.tech_secrets (tech_id, pin_hash, from_team_pin)
select t.id, s.tech_pin_hash, true
from public.techs t
join public.client_secrets s on s.client_id = t.client_id
where s.tech_pin_hash is not null;

-- client_secrets.tech_pin_hash is no longer read by the app. It stays until the code using
-- tech_secrets is live everywhere, so the running deployment keeps working; drop it later.
