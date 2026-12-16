-- Monthly AI content calendar (DECISIONS D90).
-- On the 1st of each month the AI plans ~2 posts a week for a client (research on the business,
-- its website and competitors). Approvers approve the calendar (reminders until they do); then,
-- a few days before each date, the AI makes the image and the caption and the post goes to the
-- approver like any other. Calendar posts publish on their date and don't count toward the daily
-- post limit or the review slots for technicians' photos.

-- ---------------------------------------------------------------------------
-- client settings
-- ---------------------------------------------------------------------------
alter table public.clients
  add column calendar_enabled boolean not null default false,
  -- ISO weekdays (1 = Monday … 7 = Sunday) and the local hour calendar posts go out.
  add column calendar_days smallint[] not null default '{2,5}'
    check (cardinality(calendar_days) between 1 and 7 and calendar_days <@ '{1,2,3,4,5,6,7}'::smallint[]),
  add column calendar_hour smallint not null default 10 check (calendar_hour between 0 and 23),
  add column competitors text[] not null default '{}' check (cardinality(competitors) <= 10),
  add column calendar_reminder_hours smallint not null default 6 check (calendar_reminder_hours between 1 and 72);

-- ---------------------------------------------------------------------------
-- content_calendars: one per client per month
-- ---------------------------------------------------------------------------
create table public.content_calendars (
  id               uuid primary key default gen_random_uuid(),
  client_id        uuid not null references public.clients(id) on delete cascade,
  month            date not null check (extract(day from month) = 1),
  status           text not null default 'generating'
                     check (status in ('generating', 'pending_approval', 'approved', 'failed')),
  attempt          integer not null default 1 check (attempt >= 1),
  research_summary text check (length(research_summary) <= 4000),
  feedback_note    text check (length(feedback_note) <= 1000),
  error            text,
  gen_started_at   timestamptz,
  pending_since    timestamptz,
  reminded_at      timestamptz,
  decided_by       uuid references auth.users(id) on delete set null,
  decided_at       timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (client_id, month)
);

create trigger content_calendars_updated_at
  before update on public.content_calendars
  for each row execute function public.tg_set_updated_at();

-- ---------------------------------------------------------------------------
-- calendar_items: the planned posts
-- ---------------------------------------------------------------------------
create table public.calendar_items (
  id             uuid primary key default gen_random_uuid(),
  calendar_id    uuid not null references public.content_calendars(id) on delete cascade,
  client_id      uuid not null references public.clients(id) on delete cascade,
  position       integer not null,
  scheduled_for  timestamptz not null,
  kind           text not null default 'tip' check (kind ~ '^[a-z_]{2,20}$'),
  topic          text not null check (length(topic) between 1 and 160),
  headline       text check (length(headline) <= 80),
  badge          text check (length(badge) <= 40),
  city           text check (length(city) <= 80),
  image_brief    text check (length(image_brief) <= 800),
  caption_notes  text check (length(caption_notes) <= 800),
  status         text not null default 'draft'
                   check (status in ('draft', 'planned', 'removed', 'post_created', 'skipped')),
  post_id        uuid references public.posts(id) on delete set null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

create index calendar_items_calendar_idx on public.calendar_items (calendar_id, position);
create index calendar_items_due_idx on public.calendar_items (status, scheduled_for);

create trigger calendar_items_updated_at
  before update on public.calendar_items
  for each row execute function public.tg_set_updated_at();

-- ---------------------------------------------------------------------------
-- posts made from the calendar
-- ---------------------------------------------------------------------------
alter table public.posts drop constraint if exists posts_source_check;
alter table public.posts
  add constraint posts_source_check check (source in ('ai', 'own', 'calendar')),
  add column calendar_item_id uuid references public.calendar_items(id) on delete set null,
  -- What the AI image is of, and which version (attempt) the current image was made for.
  add column image_prompt text check (length(image_prompt) <= 4000),
  add column image_attempt integer;

-- ---------------------------------------------------------------------------
-- RLS: approvers of the client (and platform admins) can read; writes go through RPCs.
-- ---------------------------------------------------------------------------
alter table public.content_calendars enable row level security;
alter table public.calendar_items enable row level security;
revoke all on public.content_calendars, public.calendar_items from anon, authenticated;
grant select on public.content_calendars, public.calendar_items to authenticated;
grant all on public.content_calendars, public.calendar_items to service_role;

create policy content_calendars_select on public.content_calendars
  for select to authenticated using (public.can_access_client(client_id));
create policy calendar_items_select on public.calendar_items
  for select to authenticated using (public.can_access_client(client_id));

-- ---------------------------------------------------------------------------
-- start_calendar   (service role) — creates the month's calendar in 'generating', or returns
-- the existing one unchanged. p_force restarts a failed one.
-- ---------------------------------------------------------------------------
create or replace function public.start_calendar(p_client uuid, p_month date, p_force boolean default false)
returns public.content_calendars
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.content_calendars;
begin
  insert into public.content_calendars (client_id, month, gen_started_at)
  values (p_client, date_trunc('month', p_month)::date, now())
  on conflict (client_id, month) do nothing
  returning * into r;
  if found then
    return r;
  end if;
  select * into r from public.content_calendars
   where client_id = p_client and month = date_trunc('month', p_month)::date
   for update;
  if p_force and r.status = 'failed' then
    update public.content_calendars
       set status = 'generating', error = null, gen_started_at = now()
     where id = r.id
    returning * into r;
  end if;
  return r;
end;
$$;

-- ---------------------------------------------------------------------------
-- save_calendar   (service role) — the AI's plan: replaces the items, → pending_approval.
-- p_items: [{scheduled_for, kind, topic, headline, badge, city, image_brief, caption_notes}]
-- ---------------------------------------------------------------------------
create or replace function public.save_calendar(p_calendar uuid, p_summary text, p_items jsonb)
returns public.content_calendars
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.content_calendars;
  v_item jsonb;
  v_pos integer := 0;
begin
  select * into r from public.content_calendars where id = p_calendar for update;
  if not found then
    raise exception 'calendar_not_found: %', p_calendar using errcode = 'P0002';
  end if;
  if r.status <> 'generating' then
    raise exception 'invalid_state: calendar is %, expected generating', r.status using errcode = 'P0001';
  end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'invalid_input: the calendar has no posts' using errcode = '22023';
  end if;

  delete from public.calendar_items where calendar_id = r.id;
  for v_item in select * from jsonb_array_elements(p_items) loop
    v_pos := v_pos + 1;
    insert into public.calendar_items (
      calendar_id, client_id, position, scheduled_for, kind, topic, headline, badge, city,
      image_brief, caption_notes
    ) values (
      r.id, r.client_id, v_pos, (v_item->>'scheduled_for')::timestamptz,
      coalesce(nullif(v_item->>'kind', ''), 'tip'), left(v_item->>'topic', 160),
      left(v_item->>'headline', 80), left(v_item->>'badge', 40), left(v_item->>'city', 80),
      left(v_item->>'image_brief', 800), left(v_item->>'caption_notes', 800)
    );
  end loop;

  update public.content_calendars
     set status = 'pending_approval',
         research_summary = left(public._clean(p_summary), 4000),
         error = null,
         pending_since = now(),
         reminded_at = null
   where id = r.id
  returning * into r;
  return r;
end;
$$;

create or replace function public.fail_calendar(p_calendar uuid, p_error text)
returns public.content_calendars
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.content_calendars;
begin
  update public.content_calendars
     set status = 'failed', error = left(coalesce(p_error, 'The calendar could not be made.'), 1000)
   where id = p_calendar and status = 'generating'
  returning * into r;
  return r;
end;
$$;

-- ---------------------------------------------------------------------------
-- decide_calendar   (authenticated approver/admin, or service role on a user's behalf)
-- APPROVE: apply the approver's edits, the remaining items become 'planned'.
-- REDO:    a new plan with the approver's note (attempt + 1).
-- p_items: [{id, topic?, headline?, image_brief?, removed?}] (edits to this calendar's items)
-- ---------------------------------------------------------------------------
create or replace function public.decide_calendar(
  p_calendar uuid,
  p_user uuid,
  p_action text,
  p_note text default null,
  p_items jsonb default '[]'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user   uuid := coalesce(auth.uid(), p_user);
  v_action text := upper(trim(coalesce(p_action, '')));
  v_note   text := public._clean(p_note);
  v_edit   jsonb;
  v_left   integer;
  r        public.content_calendars;
begin
  if v_user is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  if v_action not in ('APPROVE', 'REDO') then
    raise exception 'invalid_decision: %', p_action using errcode = '22023';
  end if;
  if v_note is not null and length(v_note) > 1000 then
    raise exception 'invalid_input: note is longer than 1000 characters' using errcode = '22023';
  end if;

  select * into r from public.content_calendars where id = p_calendar for update;
  if not found then
    raise exception 'calendar_not_found: %', p_calendar using errcode = 'P0002';
  end if;
  if not public.user_can_access_client(v_user, r.client_id) then
    raise exception 'forbidden: not an approver for this client' using errcode = '42501';
  end if;
  if r.status <> 'pending_approval' then
    return jsonb_build_object('action', 'ignore', 'status', r.status);
  end if;

  if v_action = 'REDO' then
    update public.content_calendars
       set status = 'generating', attempt = attempt + 1, feedback_note = v_note,
           gen_started_at = now(), pending_since = null, reminded_at = null,
           decided_by = v_user, decided_at = now()
     where id = r.id;
    return jsonb_build_object('action', 'redo', 'client_id', r.client_id);
  end if;

  for v_edit in select * from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) loop
    update public.calendar_items i
       set topic = coalesce(left(public._clean(v_edit->>'topic'), 160), i.topic),
           headline = case when v_edit ? 'headline' then left(public._clean(v_edit->>'headline'), 80) else i.headline end,
           image_brief = case when v_edit ? 'image_brief' then left(public._clean(v_edit->>'image_brief'), 800) else i.image_brief end,
           status = case when (v_edit->>'removed')::boolean is true then 'removed' else 'draft' end
     where i.id = (v_edit->>'id')::uuid and i.calendar_id = r.id;
  end loop;

  select count(*) into v_left from public.calendar_items where calendar_id = r.id and status = 'draft';
  if v_left = 0 then
    raise exception 'invalid_input: keep at least one post, or ask for a new calendar' using errcode = '22023';
  end if;
  update public.calendar_items set status = 'planned' where calendar_id = r.id and status = 'draft';
  update public.content_calendars
     set status = 'approved', pending_since = null, decided_by = v_user, decided_at = now()
   where id = r.id;
  return jsonb_build_object('action', 'approved', 'client_id', r.client_id, 'planned', v_left);
end;
$$;

-- ---------------------------------------------------------------------------
-- create_calendar_post   (service role) — a planned item becomes a post in 'generating' with no
-- image yet (image_attempt null). n8n makes the image, then the usual copy step runs on it.
-- ---------------------------------------------------------------------------
create or replace function public.create_calendar_post(p_item uuid, p_photo_path text, p_image_prompt text)
returns public.posts
language plpgsql
security definer
set search_path = ''
as $$
declare
  i public.calendar_items;
  r public.posts;
begin
  select * into i from public.calendar_items where id = p_item for update;
  if not found then
    raise exception 'item_not_found: %', p_item using errcode = 'P0002';
  end if;
  if i.status = 'post_created' then
    select * into r from public.posts where id = i.post_id;
    return r;
  end if;
  if i.status <> 'planned' then
    raise exception 'invalid_state: item is %, expected planned', i.status using errcode = 'P0001';
  end if;

  insert into public.posts (
    client_id, tech_id, tech_name, service_label, service_short, city, photo_path, source,
    status, attempt, layout, gen_started_at, scheduled_for, calendar_item_id, image_prompt
  ) values (
    i.client_id, null, null, left(i.topic, 120), coalesce(nullif(i.badge, ''), 'Tip'),
    coalesce(nullif(i.city, ''), 'Local'), p_photo_path, 'calendar', 'generating', 1, 'A', now(),
    i.scheduled_for, i.id, p_image_prompt
  )
  returning * into r;

  update public.calendar_items set status = 'post_created', post_id = r.id where id = i.id;
  perform public._log_event(r.id, r.client_id, 'queued', 'system',
    jsonb_build_object('source', 'calendar', 'calendar_item_id', i.id, 'topic', i.topic));
  return r;
end;
$$;

-- ---------------------------------------------------------------------------
-- set_post_image   (service role) — the AI image for the post's current version is stored.
-- ---------------------------------------------------------------------------
create or replace function public.set_post_image(p_post uuid, p_photo_path text)
returns public.posts
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.posts;
begin
  r := public._lock_post(p_post);
  if r.source <> 'calendar' then
    raise exception 'invalid_state: only calendar posts get AI images' using errcode = 'P0001';
  end if;
  if r.status <> 'generating' then
    raise exception 'invalid_state: post is %, expected generating', r.status using errcode = 'P0001';
  end if;
  update public.posts
     set photo_path = p_photo_path, image_attempt = attempt, gen_started_at = now()
   where id = p_post
  returning * into r;
  perform public._log_event(r.id, r.client_id, 'image_generated', 'n8n',
    jsonb_build_object('attempt', r.attempt, 'photo_path', p_photo_path));
  return r;
end;
$$;

-- ---------------------------------------------------------------------------
-- publish_slot / claim_next_posts: as in 000007, plus calendar posts (see the top).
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

  -- Calendar posts (D90) go out on their calendar date and don't count toward the daily limit.
  if r.source = 'calendar' then
    if r.scheduled_for is not null and now() < r.scheduled_for then
      return jsonb_build_object('state', 'wait', 'scheduled_for', r.scheduled_for);
    end if;
    update public.posts set publish_started_at = now(), scheduled_for = null where id = r.id;
    perform public._log_event(r.id, r.client_id, 'publishing', p_actor, '{}'::jsonb);
    return jsonb_build_object('state', 'go');
  end if;

  select c.max_posts_per_day, c.publish_from_hour, c.timezone
    into v_cap, v_hour, v_tz
    from public.clients c where c.id = r.client_id;

  if v_cap is not null then
    v_today := date_trunc('day', now() at time zone v_tz) at time zone v_tz;

    select count(*) into v_started
      from public.posts p
     where p.client_id = r.client_id
       and p.source <> 'calendar'
       and p.publish_started_at >= v_today;

    -- Approved posts ahead of this one that haven't gone out yet (first approved, first posted).
    select count(*) into v_ahead
      from public.posts p
     where p.client_id = r.client_id
       and p.id <> r.id
       and p.source <> 'calendar'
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
     and p.source <> 'calendar'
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

revoke execute on function public.start_calendar(uuid, date, boolean) from public, anon, authenticated;
revoke execute on function public.save_calendar(uuid, text, jsonb) from public, anon, authenticated;
revoke execute on function public.fail_calendar(uuid, text) from public, anon, authenticated;
revoke execute on function public.create_calendar_post(uuid, text, text) from public, anon, authenticated;
revoke execute on function public.set_post_image(uuid, text) from public, anon, authenticated;
revoke execute on function public.decide_calendar(uuid, uuid, text, text, jsonb) from public, anon;
grant execute on function public.start_calendar(uuid, date, boolean) to service_role;
grant execute on function public.save_calendar(uuid, text, jsonb) to service_role;
grant execute on function public.fail_calendar(uuid, text) to service_role;
grant execute on function public.create_calendar_post(uuid, text, text) to service_role;
grant execute on function public.set_post_image(uuid, text) to service_role;
grant execute on function public.decide_calendar(uuid, uuid, text, text, jsonb) to authenticated, service_role;
