-- Daily post limit (admin setting): at most N posts go out per client per day, in the client's
-- time zone. Approved posts beyond the limit wait in 'publishing' with scheduled_for set, and go
-- out in approval order on the following days at publish_from_hour (client time).

alter table public.clients
  add column max_posts_per_day integer check (max_posts_per_day between 1 and 20),
  add column publish_from_hour smallint not null default 9 check (publish_from_hour between 0 and 23);

comment on column public.clients.max_posts_per_day is
  'At most this many posts are published per day (client time zone). Null = no limit.';
comment on column public.clients.publish_from_hour is
  'Local hour (0-23) at which posts held back by the daily limit go out.';

alter table public.posts
  add column scheduled_for timestamptz;

comment on column public.posts.scheduled_for is
  'Set while an approved post waits for the daily limit: the earliest time it may be published.';

-- ---------------------------------------------------------------------------
-- publish_slot   (service role)
-- The capped replacement for mark_publishing. Returns
--   {"state": "go"}                          → you own the publish (publish_started_at set)
--   {"state": "wait", "scheduled_for": ...}  → held back by the daily limit
--   {"state": "skip"}                        → not publishable / someone else started it
-- ---------------------------------------------------------------------------
create or replace function public.publish_slot(p_post uuid, p_actor text default 'n8n')
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  r          public.posts;
  v_cap      integer;
  v_hour     smallint;
  v_tz       text;
  v_today    timestamptz;
  v_started  integer;
  v_ahead    integer;
  v_left     integer;
  v_days     integer;
  v_when     timestamptz;
begin
  r := public._lock_post(p_post);
  -- One decision at a time per client, so two posts can't both take the last slot.
  perform pg_advisory_xact_lock(hashtextextended('publish_slot:' || r.client_id::text, 0));
  select * into r from public.posts where id = p_post;

  if r.status <> 'publishing' or r.publish_started_at is not null then
    return jsonb_build_object('state', 'skip', 'status', r.status);
  end if;

  select c.max_posts_per_day, c.publish_from_hour, c.timezone
    into v_cap, v_hour, v_tz
    from public.clients c where c.id = r.client_id;

  if v_cap is not null then
    v_today := date_trunc('day', now() at time zone v_tz) at time zone v_tz;

    select count(*) into v_started
      from public.posts p
     where p.client_id = r.client_id
       and p.publish_started_at >= v_today;

    -- Approved posts ahead of this one that haven't gone out yet (first approved, first posted).
    select count(*) into v_ahead
      from public.posts p
     where p.client_id = r.client_id
       and p.id <> r.id
       and p.status = 'publishing'
       and p.publish_started_at is null
       and (coalesce(p.decided_at, p.updated_at), p.id) < (coalesce(r.decided_at, r.updated_at), r.id);

    v_left := greatest(v_cap - v_started, 0);

    if v_ahead >= v_left or (r.scheduled_for is not null and now() < r.scheduled_for) then
      if v_ahead < v_left then
        v_when := r.scheduled_for;  -- room today, but it was promised a later time
      else
        v_days := 1 + (v_ahead - v_left) / v_cap;
        v_when := (date_trunc('day', now() at time zone v_tz)
                   + make_interval(days => v_days, hours => v_hour)) at time zone v_tz;
      end if;
      if r.scheduled_for is distinct from v_when then
        update public.posts set scheduled_for = v_when where id = r.id;
        perform public._log_event(r.id, r.client_id, 'scheduled', p_actor,
          jsonb_build_object('scheduled_for', v_when, 'daily_limit', v_cap, 'attempt', r.attempt));
      end if;
      return jsonb_build_object('state', 'wait', 'scheduled_for', v_when);
    end if;
  end if;

  update public.posts
     set publish_started_at = now(), scheduled_for = null
   where id = r.id;
  perform public._log_event(r.id, r.client_id, 'publishing', p_actor, '{}'::jsonb);
  return jsonb_build_object('state', 'go');
end;
$$;

-- ---------------------------------------------------------------------------
-- claim_next_posts: posts held back by the daily limit don't take review slots, so approvers can
-- keep reviewing while approved posts wait their turn. Otherwise unchanged.
-- ---------------------------------------------------------------------------
create or replace function public.claim_next_posts(p_client uuid, p_actor text default 'n8n')
returns setof public.posts
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_max   integer;
  v_busy  integer;
  v_slots integer;
  r       public.posts;
begin
  perform pg_advisory_xact_lock(hashtextextended('claim_next_posts:' || p_client::text, 0));

  -- 1. Fail anything stuck in generating for more than 15 minutes.
  for r in
    update public.posts p
       set status = 'failed',
           error  = 'Design generation timed out after 15 minutes.'
     where p.client_id = p_client
       and p.status = 'generating'
       and p.gen_started_at < now() - interval '15 minutes'
    returning p.*
  loop
    perform public._log_event(r.id, r.client_id, 'failed', 'system',
      jsonb_build_object('from_status', 'generating', 'reason', 'generation_timeout', 'attempt', r.attempt));
  end loop;

  -- 2. Fill free slots with the oldest queued posts.
  select c.max_pending into v_max from public.clients c where c.id = p_client and c.active;
  if v_max is null then
    return;
  end if;

  select count(*) into v_busy
    from public.posts p
   where p.client_id = p_client
     and (p.status in ('generating', 'pending_approval')
          or (p.status = 'publishing' and p.scheduled_for is null));

  v_slots := v_max - v_busy;
  if v_slots <= 0 then
    return;
  end if;

  for r in
    with next_posts as (
      select p.id
        from public.posts p
       where p.client_id = p_client and p.status = 'queued'
       order by p.created_at, p.id
       limit v_slots
       for update skip locked
    )
    update public.posts p
       set status = 'generating',
           gen_started_at = now(),
           attempt = p.attempt + 1,
           layout = 'A',
           error = null
      from next_posts n
     where p.id = n.id
    returning p.*
  loop
    perform public._log_event(r.id, r.client_id, 'claimed', p_actor,
      jsonb_build_object('attempt', r.attempt, 'layout', r.layout));
    return next r;
  end loop;
end;
$$;

revoke execute on function public.publish_slot(uuid, text) from public, anon, authenticated;
grant execute on function public.publish_slot(uuid, text) to service_role;
