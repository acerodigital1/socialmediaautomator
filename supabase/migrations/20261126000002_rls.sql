-- Social Autopilot: row-level security and grants (brief §5.4, §15)
--
-- Model:
--   * Approvers and client admins read their own client's data.
--   * Platform admins (members.client_id is null, role admin) read everything.
--   * Browser clients (anon / authenticated) never write tables directly. Writes go
--     through server routes (service role) or the RPCs in 20261126000003_rpc.sql.
--   * client_secrets and rate_limits: RLS on, no policies, no grants -> service role only.
--   * Techs never query Supabase directly; their requests use server routes.

-- ---------------------------------------------------------------------------
-- Membership helpers (security definer so policies can read members without recursion)
-- ---------------------------------------------------------------------------
create or replace function public.user_is_platform_admin(p_user uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.members m
    where m.user_id = p_user and m.client_id is null and m.role = 'admin'
  );
$$;

create or replace function public.user_can_access_client(p_user uuid, p_client uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_user is not null and (
    public.user_is_platform_admin(p_user)
    or exists (
      select 1 from public.members m
      where m.user_id = p_user and m.client_id = p_client and m.role in ('admin', 'approver')
    )
  );
$$;

create or replace function public.is_platform_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.user_is_platform_admin(auth.uid());
$$;

create or replace function public.can_access_client(p_client uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.user_can_access_client(auth.uid(), p_client);
$$;

revoke execute on function public.user_is_platform_admin(uuid) from public, anon, authenticated;
revoke execute on function public.user_can_access_client(uuid, uuid) from public, anon, authenticated;
grant execute on function public.user_is_platform_admin(uuid) to service_role;
grant execute on function public.user_can_access_client(uuid, uuid) to service_role;

revoke execute on function public.is_platform_admin() from public, anon;
revoke execute on function public.can_access_client(uuid) from public, anon;
grant execute on function public.is_platform_admin() to authenticated, service_role;
grant execute on function public.can_access_client(uuid) to authenticated, service_role;

-- Trigger functions don't need to be callable by API roles.
revoke execute on function public.tg_set_updated_at() from public, anon, authenticated;
revoke execute on function public.tg_clients_validate_timezone() from public, anon, authenticated;
revoke execute on function public.tg_post_events_append_only() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Enable RLS everywhere
-- ---------------------------------------------------------------------------
alter table public.clients            enable row level security;
alter table public.client_secrets     enable row level security;
alter table public.members            enable row level security;
alter table public.techs              enable row level security;
alter table public.posts              enable row level security;
alter table public.post_events        enable row level security;
alter table public.push_subscriptions enable row level security;
alter table public.platform_status    enable row level security;
alter table public.template_history   enable row level security;
alter table public.rate_limits        enable row level security;

-- ---------------------------------------------------------------------------
-- Grants: start from nothing for browser roles, then add back reads.
-- (Supabase grants ALL on new public tables to anon/authenticated by default.)
-- ---------------------------------------------------------------------------
revoke all on all tables in schema public from anon, authenticated;

grant select on public.clients            to authenticated;
grant select on public.members            to authenticated;
grant select on public.techs              to authenticated;
grant select on public.posts              to authenticated;
grant select on public.post_events        to authenticated;
grant select on public.platform_status    to authenticated;
grant select on public.template_history   to authenticated;
grant select, delete on public.push_subscriptions to authenticated;

grant all on all tables in schema public to service_role;

-- ---------------------------------------------------------------------------
-- Policies
-- ---------------------------------------------------------------------------
create policy clients_select on public.clients
  for select to authenticated
  using (public.can_access_client(id));

create policy members_select on public.members
  for select to authenticated
  using (user_id = auth.uid() or public.is_platform_admin()
         or (client_id is not null and public.can_access_client(client_id)));

create policy techs_select on public.techs
  for select to authenticated
  using (public.can_access_client(client_id));

create policy posts_select on public.posts
  for select to authenticated
  using (public.can_access_client(client_id));

create policy post_events_select on public.post_events
  for select to authenticated
  using (public.can_access_client(client_id));

create policy platform_status_select on public.platform_status
  for select to authenticated
  using (public.can_access_client(client_id));

create policy template_history_select on public.template_history
  for select to authenticated
  using (public.is_platform_admin());

create policy push_subscriptions_select_own on public.push_subscriptions
  for select to authenticated
  using (user_id = auth.uid());

create policy push_subscriptions_delete_own on public.push_subscriptions
  for delete to authenticated
  using (user_id = auth.uid());

-- client_secrets: intentionally no policies.
-- rate_limits: intentionally no policies.
