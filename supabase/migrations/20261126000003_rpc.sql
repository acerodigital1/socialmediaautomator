-- Social Autopilot: state-machine RPCs (brief §5.3, §6)
--
-- Every post status change goes through a function in this file, and every function that
-- changes state writes a post_events row in the same transaction.
--
-- Idempotency rules:
--   * Calling a transition when the post is already in the target state is a no-op that
--     returns the current row (no event).
--   * Calling it from an incompatible state raises 'invalid_state: ...'.
--   * mark_publishing / mark_reminded return 0 rows when someone else already did the work,
--     so concurrent n8n runs can tell whether they own the step.
--
-- Error messages start with a stable code: post_not_found, invalid_state, copy_missing,
-- design_missing, forbidden, invalid_decision, invalid_input, not_authenticated, client_not_found.

-- ---------------------------------------------------------------------------
-- Internal helpers (not callable through the API)
-- ---------------------------------------------------------------------------
create or replace function public._log_event(
  p_post uuid, p_client uuid, p_type text, p_actor text, p_data jsonb default '{}'::jsonb
)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.post_events (post_id, client_id, type, actor, data)
  values (p_post, p_client, p_type, p_actor, coalesce(p_data, '{}'::jsonb));
$$;

create or replace function public._lock_post(p_post uuid)
returns public.posts
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.posts;
begin
  select * into r from public.posts where id = p_post for update;
  if not found then
    raise exception 'post_not_found: %', p_post using errcode = 'P0002';
  end if;
  return r;
end;
$$;

create or replace function public._user_display_name(p_user uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select coalesce(nullif(trim(m.display_name), ''), m.email)
       from public.members m
      where m.user_id = p_user
      order by (m.display_name is null), m.created_at
      limit 1),
    (select u.email from auth.users u where u.id = p_user)
  );
$$;

create or replace function public._clean(p_text text)
returns text
language sql
immutable
set search_path = ''
as $$
  select nullif(trim(p_text), '');
$$;

-- ---------------------------------------------------------------------------
-- create_post: tech upload -> queued   (service role; called by POST /api/tech/posts)
-- ---------------------------------------------------------------------------
create or replace function public.create_post(
  p_client uuid,
  p_tech uuid,
  p_service_label text,
  p_service_short text,
  p_city text,
  p_photo_path text
)
returns public.posts
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tech public.techs;
  r public.posts;
begin
  if not exists (select 1 from public.clients c where c.id = p_client and c.active) then
    raise exception 'client_not_found: %', p_client using errcode = 'P0002';
  end if;

  if p_tech is not null then
    select * into v_tech from public.techs t where t.id = p_tech and t.client_id = p_client and t.active;
    if not found then
      raise exception 'forbidden: tech does not belong to client' using errcode = '42501';
    end if;
  end if;

  if public._clean(p_service_label) is null or public._clean(p_service_short) is null
     or public._clean(p_city) is null or public._clean(p_photo_path) is null then
    raise exception 'invalid_input: service, city and photo are required' using errcode = '22023';
  end if;

  insert into public.posts (client_id, tech_id, tech_name, service_label, service_short, city, photo_path)
  values (p_client, p_tech, v_tech.name, trim(p_service_label), trim(p_service_short), trim(p_city), trim(p_photo_path))
  returning * into r;

  perform public._log_event(
    r.id, r.client_id, 'queued',
    case when p_tech is null then 'system' else 'tech:' || p_tech::text end,
    jsonb_build_object('service', r.service_label, 'city', r.city)
  );
  return r;
end;
$$;

-- ---------------------------------------------------------------------------
-- claim_next_posts   (service role)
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
     and p.status in ('generating', 'pending_approval', 'publishing');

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

-- ---------------------------------------------------------------------------
-- set_copy   (service role)
-- ---------------------------------------------------------------------------
create or replace function public.set_copy(
  p_post uuid,
  p_headline text,
  p_badge text,
  p_caption text,
  p_hashtags text,
  p_alt_text text,
  p_actor text default 'n8n'
)
returns public.posts
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.posts;
begin
  r := public._lock_post(p_post);
  if r.status <> 'generating' then
    raise exception 'invalid_state: post is %, expected generating', r.status using errcode = 'P0001';
  end if;
  if public._clean(p_headline) is null or public._clean(p_badge) is null then
    raise exception 'copy_missing: headline and badge are required' using errcode = '22023';
  end if;

  update public.posts
     set headline = trim(p_headline),
         badge    = trim(p_badge),
         caption  = public._clean(p_caption),
         hashtags = public._clean(p_hashtags),
         alt_text = public._clean(p_alt_text)
   where id = p_post
  returning * into r;

  perform public._log_event(r.id, r.client_id, 'copy_written', p_actor,
    jsonb_build_object('attempt', r.attempt, 'layout', r.layout));
  return r;
end;
$$;

-- ---------------------------------------------------------------------------
-- mark_rendered   (service role; called by /api/internal/render)
-- ---------------------------------------------------------------------------
create or replace function public.mark_rendered(
  p_post uuid,
  p_design_path text,
  p_design_url text,
  p_actor text default 'system'
)
returns public.posts
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.posts;
begin
  r := public._lock_post(p_post);
  if r.status not in ('generating', 'pending_approval') then
    raise exception 'invalid_state: post is %, expected generating or pending_approval', r.status using errcode = 'P0001';
  end if;
  if public._clean(p_design_path) is null or public._clean(p_design_url) is null then
    raise exception 'invalid_input: design_path and design_url are required' using errcode = '22023';
  end if;

  update public.posts
     set design_path = p_design_path,
         design_url  = p_design_url,
         design_rendered_at = now()
   where id = p_post
  returning * into r;

  perform public._log_event(r.id, r.client_id, 'rendered', p_actor,
    jsonb_build_object('attempt', r.attempt, 'layout', r.layout, 'design_path', p_design_path));
  return r;
end;
$$;

-- ---------------------------------------------------------------------------
-- mark_pending: generating -> pending_approval   (service role)
-- ---------------------------------------------------------------------------
create or replace function public.mark_pending(p_post uuid, p_actor text default 'n8n')
returns public.posts
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.posts;
begin
  r := public._lock_post(p_post);
  if r.status = 'pending_approval' then
    return r;
  end if;
  if r.status <> 'generating' then
    raise exception 'invalid_state: post is %, expected generating', r.status using errcode = 'P0001';
  end if;
  if r.headline is null or r.badge is null then
    raise exception 'copy_missing: call set_copy first' using errcode = 'P0001';
  end if;
  if r.design_url is null then
    raise exception 'design_missing: call /api/internal/render first' using errcode = 'P0001';
  end if;

  update public.posts
     set status = 'pending_approval',
         pending_since = now(),
         reminded_at = null
   where id = p_post
  returning * into r;

  perform public._log_event(r.id, r.client_id, 'pending_approval', p_actor,
    jsonb_build_object('attempt', r.attempt, 'layout', r.layout));
  return r;
end;
$$;

-- ---------------------------------------------------------------------------
-- decide_post   (authenticated approver/admin, or service role on a user's behalf)
--
-- For a logged-in caller, p_user is ignored and auth.uid() is used, so nobody can act as
-- someone else. With the service role (no JWT subject), p_user is required.
-- p_caption (optional, APPROVE only) replaces the caption; the edit is recorded in history.
-- ---------------------------------------------------------------------------
create or replace function public.decide_post(
  p_post uuid,
  p_user uuid,
  p_decision text,
  p_note text default null,
  p_caption text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user     uuid := coalesce(auth.uid(), p_user);
  v_decision text := upper(trim(coalesce(p_decision, '')));
  v_note     text := public._clean(p_note);
  v_caption  text := public._clean(p_caption);
  v_name     text;
  v_max      integer;
  v_entry    jsonb;
  v_edited   boolean := false;
  r          public.posts;
begin
  if v_user is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  if v_decision not in ('APPROVE', 'REJECT') then
    raise exception 'invalid_decision: %', p_decision using errcode = '22023';
  end if;
  if v_note is not null and length(v_note) > 1000 then
    raise exception 'invalid_input: note is longer than 1000 characters' using errcode = '22023';
  end if;
  if v_caption is not null and length(v_caption) > 2200 then
    raise exception 'invalid_input: caption is longer than 2200 characters' using errcode = '22023';
  end if;

  r := public._lock_post(p_post);

  if not public.user_can_access_client(v_user, r.client_id) then
    raise exception 'forbidden: not an approver for this client' using errcode = '42501';
  end if;

  if r.status <> 'pending_approval' then
    return jsonb_build_object(
      'action', 'ignore',
      'reason', 'not_pending',
      'status', r.status,
      'decided_by', r.decided_by,
      'decided_by_name', public._user_display_name(r.decided_by),
      'decided_at', r.decided_at
    );
  end if;

  v_name := public._user_display_name(v_user);

  if v_decision = 'APPROVE' then
    v_edited := v_caption is not null and v_caption is distinct from r.caption;
    if v_edited then
      update public.posts
         set history = history || jsonb_build_array(jsonb_build_object(
               'kind', 'caption_edit',
               'attempt', r.attempt,
               'layout', r.layout,
               'before', r.caption,
               'after', v_caption,
               'edited_by', v_user,
               'edited_by_name', v_name,
               'edited_at', now())),
             caption = v_caption
       where id = p_post;
    end if;

    update public.posts
       set status = 'publishing',
           publish_started_at = null,
           decided_by = v_user,
           decided_at = now()
     where id = p_post
    returning * into r;

    perform public._log_event(r.id, r.client_id, 'approved', 'user:' || v_user::text,
      jsonb_build_object('attempt', r.attempt, 'caption_edited', v_edited));
    return jsonb_build_object('action', 'publish');
  end if;

  -- REJECT
  select c.max_attempts into v_max from public.clients c where c.id = r.client_id;

  v_entry := jsonb_build_object(
    'kind', 'rejected',
    'attempt', r.attempt,
    'layout', r.layout,
    'headline', r.headline,
    'badge', r.badge,
    'caption', r.caption,
    'hashtags', r.hashtags,
    'design_url', r.design_url,
    'rejected_by', v_user,
    'rejected_by_name', v_name,
    'note', v_note,
    'rejected_at', now()
  );

  perform public._log_event(r.id, r.client_id, 'rejected', 'user:' || v_user::text,
    jsonb_build_object('attempt', r.attempt, 'note', v_note));

  if r.attempt < v_max then
    update public.posts
       set history = history || jsonb_build_array(v_entry),
           reject_note = v_note,
           status = 'generating',
           attempt = attempt + 1,
           layout = 'B',
           gen_started_at = now(),
           pending_since = null,
           reminded_at = null,
           headline = null, badge = null, caption = null, hashtags = null, alt_text = null,
           design_path = null, design_url = null, design_rendered_at = null,
           decided_by = v_user,
           decided_at = now()
     where id = p_post
    returning * into r;

    perform public._log_event(r.id, r.client_id, 'regenerating', 'system',
      jsonb_build_object('attempt', r.attempt, 'layout', r.layout));
    return jsonb_build_object('action', 'regenerate');
  end if;

  update public.posts
     set history = history || jsonb_build_array(v_entry),
         reject_note = v_note,
         status = 'scrapped',
         decided_by = v_user,
         decided_at = now()
   where id = p_post
  returning * into r;

  perform public._log_event(r.id, r.client_id, 'scrapped', 'system',
    jsonb_build_object('reason', 'max_attempts', 'attempt', r.attempt));
  return jsonb_build_object('action', 'scrap');
end;
$$;

-- ---------------------------------------------------------------------------
-- mark_publishing   (service role)
-- Returns the row only if THIS call claimed the publish step; 0 rows otherwise.
-- ---------------------------------------------------------------------------
create or replace function public.mark_publishing(p_post uuid, p_actor text default 'n8n')
returns setof public.posts
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.posts;
begin
  r := public._lock_post(p_post);
  if r.status <> 'publishing' or r.publish_started_at is not null then
    return;
  end if;

  update public.posts set publish_started_at = now() where id = p_post returning * into r;
  perform public._log_event(r.id, r.client_id, 'publishing', p_actor, '{}'::jsonb);
  return next r;
end;
$$;

-- ---------------------------------------------------------------------------
-- mark_posted   (service role)
-- p_error records a partial failure (one platform failed); the post is still 'posted'.
-- ---------------------------------------------------------------------------
create or replace function public.mark_posted(
  p_post uuid,
  p_fb_post_id text,
  p_ig_media_id text,
  p_fb_permalink text,
  p_ig_permalink text,
  p_error text default null,
  p_actor text default 'n8n'
)
returns public.posts
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.posts;
begin
  r := public._lock_post(p_post);
  if r.status = 'posted' then
    return r;
  end if;
  if r.status <> 'publishing' then
    raise exception 'invalid_state: post is %, expected publishing', r.status using errcode = 'P0001';
  end if;
  if public._clean(p_fb_post_id) is null and public._clean(p_ig_media_id) is null then
    raise exception 'invalid_input: at least one of fb_post_id / ig_media_id is required (use mark_failed if both failed)'
      using errcode = '22023';
  end if;

  update public.posts
     set status = 'posted',
         fb_post_id   = public._clean(p_fb_post_id),
         ig_media_id  = public._clean(p_ig_media_id),
         fb_permalink = public._clean(p_fb_permalink),
         ig_permalink = public._clean(p_ig_permalink),
         published_at = now(),
         error = public._clean(p_error)
   where id = p_post
  returning * into r;

  perform public._log_event(r.id, r.client_id, 'posted', p_actor, jsonb_build_object(
    'facebook', r.fb_post_id is not null,
    'instagram', r.ig_media_id is not null,
    'error', r.error));
  return r;
end;
$$;

-- ---------------------------------------------------------------------------
-- mark_failed   (service role)
-- ---------------------------------------------------------------------------
create or replace function public.mark_failed(p_post uuid, p_error text, p_actor text default 'n8n')
returns public.posts
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.posts;
  v_from public.post_status;
begin
  r := public._lock_post(p_post);
  if r.status = 'failed' then
    return r;
  end if;
  if r.status not in ('generating', 'publishing') then
    raise exception 'invalid_state: post is %, expected generating or publishing', r.status using errcode = 'P0001';
  end if;
  v_from := r.status;

  update public.posts
     set status = 'failed',
         error = coalesce(public._clean(p_error), 'Unknown error')
   where id = p_post
  returning * into r;

  perform public._log_event(r.id, r.client_id, 'failed', p_actor,
    jsonb_build_object('from_status', v_from, 'error', r.error, 'attempt', r.attempt));
  return r;
end;
$$;

-- ---------------------------------------------------------------------------
-- mark_reminded   (service role)
-- Returns the row only if a reminder is due and THIS call took it; 0 rows otherwise.
-- ---------------------------------------------------------------------------
create or replace function public.mark_reminded(p_post uuid, p_actor text default 'n8n')
returns setof public.posts
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.posts;
begin
  r := public._lock_post(p_post);
  if r.status <> 'pending_approval' or r.reminded_at is not null then
    return;
  end if;

  update public.posts set reminded_at = now() where id = p_post returning * into r;
  perform public._log_event(r.id, r.client_id, 'reminded', p_actor,
    jsonb_build_object('pending_since', r.pending_since));
  return next r;
end;
$$;

-- ---------------------------------------------------------------------------
-- auto_scrap_stale   (service role)
-- ---------------------------------------------------------------------------
create or replace function public.auto_scrap_stale(p_client uuid, p_actor text default 'n8n')
returns setof public.posts
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.posts;
begin
  for r in
    update public.posts p
       set status = 'scrapped',
           decided_at = now(),
           decided_by = null
      from public.clients c
     where c.id = p.client_id
       and p.client_id = p_client
       and p.status = 'pending_approval'
       and p.pending_since < now() - make_interval(hours => c.auto_scrap_hours)
    returning p.*
  loop
    perform public._log_event(r.id, r.client_id, 'auto_scrapped', p_actor,
      jsonb_build_object('pending_since', r.pending_since, 'attempt', r.attempt));
    return next r;
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- Admin actions   (service role; the admin API route checks the caller is an admin)
-- ---------------------------------------------------------------------------

-- retry_post: failed -> publishing (if it failed while publishing) or generating (same attempt).
create or replace function public.retry_post(p_post uuid, p_actor text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.posts;
  v_from text;
begin
  r := public._lock_post(p_post);
  if r.status <> 'failed' then
    raise exception 'invalid_state: post is %, expected failed', r.status using errcode = 'P0001';
  end if;

  select e.data->>'from_status' into v_from
    from public.post_events e
   where e.post_id = p_post and e.type = 'failed'
   order by e.seq desc
   limit 1;

  if v_from = 'publishing' then
    update public.posts
       set status = 'publishing', publish_started_at = null, error = null
     where id = p_post
    returning * into r;
    perform public._log_event(r.id, r.client_id, 'retry', p_actor, jsonb_build_object('to_status', 'publishing'));
    return jsonb_build_object('action', 'publish', 'status', r.status);
  end if;

  update public.posts
     set status = 'generating',
         gen_started_at = now(),
         error = null,
         headline = null, badge = null, caption = null, hashtags = null, alt_text = null,
         design_path = null, design_url = null, design_rendered_at = null
   where id = p_post
  returning * into r;
  perform public._log_event(r.id, r.client_id, 'retry', p_actor,
    jsonb_build_object('to_status', 'generating', 'attempt', r.attempt, 'layout', r.layout));
  return jsonb_build_object('action', 'regenerate', 'status', r.status);
end;
$$;

-- requeue_post: failed/scrapped -> queued, starting over at attempt 0. History is kept.
create or replace function public.requeue_post(p_post uuid, p_actor text)
returns public.posts
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.posts;
begin
  r := public._lock_post(p_post);
  if r.status = 'queued' then
    return r;
  end if;
  if r.status not in ('failed', 'scrapped') then
    raise exception 'invalid_state: post is %, expected failed or scrapped', r.status using errcode = 'P0001';
  end if;

  update public.posts
     set status = 'queued', attempt = 0, layout = 'A', error = null, reject_note = null,
         headline = null, badge = null, caption = null, hashtags = null, alt_text = null,
         design_path = null, design_url = null, design_rendered_at = null,
         gen_started_at = null, publish_started_at = null, pending_since = null, reminded_at = null,
         decided_by = null, decided_at = null
   where id = p_post
  returning * into r;

  perform public._log_event(r.id, r.client_id, 'requeued', p_actor, '{}'::jsonb);
  return r;
end;
$$;

-- force_scrap: any non-terminal, not-publishing post -> scrapped.
create or replace function public.force_scrap(p_post uuid, p_reason text, p_actor text)
returns public.posts
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.posts;
begin
  r := public._lock_post(p_post);
  if r.status = 'scrapped' then
    return r;
  end if;
  if r.status in ('posted', 'publishing') then
    raise exception 'invalid_state: post is %, cannot scrap', r.status using errcode = 'P0001';
  end if;

  update public.posts set status = 'scrapped', decided_at = now() where id = p_post returning * into r;
  perform public._log_event(r.id, r.client_id, 'scrapped', p_actor,
    jsonb_build_object('forced', true, 'reason', public._clean(p_reason)));
  return r;
end;
$$;

-- ---------------------------------------------------------------------------
-- rate_limit_hit: fixed-window counter. Returns true while the caller is within the limit.
-- ---------------------------------------------------------------------------
create or replace function public.rate_limit_hit(p_key text, p_max integer, p_window_seconds integer)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  insert into public.rate_limits as rl (key, window_start, count)
  values (p_key, now(), 1)
  on conflict (key) do update
    set count = case when rl.window_start <= now() - make_interval(secs => p_window_seconds)
                     then 1 else rl.count + 1 end,
        window_start = case when rl.window_start <= now() - make_interval(secs => p_window_seconds)
                            then now() else rl.window_start end
  returning count into v_count;
  return v_count <= p_max;
end;
$$;

-- ---------------------------------------------------------------------------
-- Execute grants. Postgres grants EXECUTE to PUBLIC by default, and Supabase also grants
-- to anon/authenticated, so revoke explicitly and grant back only what each role needs.
-- ---------------------------------------------------------------------------
do $$
declare
  f text;
begin
  foreach f in array array[
    'public._log_event(uuid, uuid, text, text, jsonb)',
    'public._lock_post(uuid)',
    'public._user_display_name(uuid)',
    'public._clean(text)',
    'public.create_post(uuid, uuid, text, text, text, text)',
    'public.claim_next_posts(uuid, text)',
    'public.set_copy(uuid, text, text, text, text, text, text)',
    'public.mark_rendered(uuid, text, text, text)',
    'public.mark_pending(uuid, text)',
    'public.decide_post(uuid, uuid, text, text, text)',
    'public.mark_publishing(uuid, text)',
    'public.mark_posted(uuid, text, text, text, text, text, text)',
    'public.mark_failed(uuid, text, text)',
    'public.mark_reminded(uuid, text)',
    'public.auto_scrap_stale(uuid, text)',
    'public.retry_post(uuid, text)',
    'public.requeue_post(uuid, text)',
    'public.force_scrap(uuid, text, text)',
    'public.rate_limit_hit(text, integer, integer)'
  ]
  loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
  end loop;

  foreach f in array array[
    'public.create_post(uuid, uuid, text, text, text, text)',
    'public.claim_next_posts(uuid, text)',
    'public.set_copy(uuid, text, text, text, text, text, text)',
    'public.mark_rendered(uuid, text, text, text)',
    'public.mark_pending(uuid, text)',
    'public.decide_post(uuid, uuid, text, text, text)',
    'public.mark_publishing(uuid, text)',
    'public.mark_posted(uuid, text, text, text, text, text, text)',
    'public.mark_failed(uuid, text, text)',
    'public.mark_reminded(uuid, text)',
    'public.auto_scrap_stale(uuid, text)',
    'public.retry_post(uuid, text)',
    'public.requeue_post(uuid, text)',
    'public.force_scrap(uuid, text, text)',
    'public.rate_limit_hit(text, integer, integer)'
  ]
  loop
    execute format('grant execute on function %s to service_role', f);
  end loop;
end;
$$;

grant execute on function public.decide_post(uuid, uuid, text, text, text) to authenticated;
