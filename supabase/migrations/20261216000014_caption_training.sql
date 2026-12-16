-- Training the AI on caption writing (DECISIONS D89).
--   app_settings.caption_rules     : the master writing rules for every client (Admin → Settings)
--   clients.caption_instructions   : extra instructions for one client
--   clients.caption_examples       : captions the client likes (style examples, up to 5)
--   clients.learn_from_approved    : also show the AI this client's recently approved captions

create table public.app_settings (
  key         text primary key check (key ~ '^[a-z_]{2,40}$'),
  value       text not null check (length(value) <= 8000),
  updated_by  uuid references auth.users(id) on delete set null,
  updated_at  timestamptz not null default now()
);

create trigger app_settings_updated_at
  before update on public.app_settings
  for each row execute function public.tg_set_updated_at();

-- Service role only (the admin API checks the platform admin first).
alter table public.app_settings enable row level security;
revoke all on public.app_settings from anon, authenticated;
grant all on public.app_settings to service_role;

alter table public.clients
  add column caption_instructions text check (length(caption_instructions) <= 2000),
  add column caption_examples text[] not null default '{}'
    check (cardinality(caption_examples) <= 5),
  add column learn_from_approved boolean not null default true;
