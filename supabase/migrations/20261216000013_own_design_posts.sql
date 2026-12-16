-- Two ways to create a post (DECISIONS D88):
--   source 'ai'  : photo + service + city → n8n writes the copy, the template makes the design (as before)
--   source 'own' : the technician uploads a finished design and writes the caption → straight to the
--                  approver, no AI and no template. A rejected own design always goes back to the
--                  technician (FIX), never to an AI redesign.

alter table public.posts
  add column source text not null default 'ai' check (source in ('ai', 'own'));

-- ---------------------------------------------------------------------------
-- create_own_post   (service role; POST /api/tech/posts with mode "own")
-- Creates the post in 'generating' with the technician's copy; the app then stores the design
-- (fitted for Instagram), calls mark_rendered and mark_pending. Idempotent on photo_path.
-- ---------------------------------------------------------------------------
create or replace function public.create_own_post(
  p_client uuid,
  p_tech uuid,
  p_service_label text,
  p_service_short text,
  p_city text,
  p_photo_path text,
  p_caption text,
  p_hashtags text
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
  select * into v_tech from public.techs t where t.id = p_tech and t.client_id = p_client and t.active;
  if not found then
    raise exception 'forbidden: tech does not belong to client' using errcode = '42501';
  end if;
  if public._clean(p_service_label) is null or public._clean(p_service_short) is null
     or public._clean(p_city) is null or public._clean(p_photo_path) is null then
    raise exception 'invalid_input: service, city and design are required' using errcode = '22023';
  end if;
  if public._clean(p_caption) is null then
    raise exception 'invalid_input: write a caption' using errcode = '22023';
  end if;
  if length(public._clean(p_caption)) + coalesce(length(public._clean(p_hashtags)), 0) > 2150 then
    raise exception 'invalid_input: the caption and hashtags are too long for Instagram' using errcode = '22023';
  end if;

  insert into public.posts (
    client_id, tech_id, tech_name, service_label, service_short, city, photo_path, source,
    status, attempt, layout, headline, badge, caption, hashtags, alt_text, gen_started_at
  )
  values (
    p_client, p_tech, v_tech.name, trim(p_service_label), trim(p_service_short), trim(p_city),
    trim(p_photo_path), 'own', 'generating', 1, 'A', trim(p_service_label), trim(p_service_short),
    public._clean(p_caption), public._clean(p_hashtags),
    left('Completed ' || lower(trim(p_service_label)) || ' work in ' || trim(p_city) || '.', 220),
    now()
  )
  on conflict (photo_path) do nothing
  returning * into r;

  if not found then
    select * into r from public.posts where photo_path = trim(p_photo_path);
    if r.client_id <> p_client then
      raise exception 'forbidden: photo belongs to another client' using errcode = '42501';
    end if;
    return r;
  end if;

  perform public._log_event(r.id, r.client_id, 'queued', 'tech:' || p_tech::text,
    jsonb_build_object('service', r.service_label, 'city', r.city, 'source', 'own'));
  return r;
end;
$$;

revoke execute on function public.create_own_post(uuid, uuid, text, text, text, text, text, text)
  from public, anon, authenticated;
grant execute on function public.create_own_post(uuid, uuid, text, text, text, text, text, text)
  to service_role;

-- ---------------------------------------------------------------------------
-- decide_post: unchanged from 000009 except the own-design check before REJECT.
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
  if v_decision not in ('APPROVE', 'REJECT', 'FIX') then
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

  -- The technician's own design (D88): no AI redesign; it can only go back to them to fix.
  if v_decision = 'REJECT' and r.source = 'own' then
    raise exception 'invalid_input: this is the technician''s own design; send it back to them to fix'
      using errcode = '22023';
  end if;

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

  if v_decision = 'FIX' then
    -- Back to the technician who took the photo, with what to fix. Doesn't use up a version.
    if v_note is null then
      raise exception 'invalid_input: tell the technician what to fix' using errcode = '22023';
    end if;
    if r.tech_id is null then
      raise exception 'invalid_input: this post has no technician to send it to' using errcode = '22023';
    end if;
    update public.posts
       set history = history || jsonb_build_array(jsonb_build_object(
             'kind', 'fix_requested',
             'attempt', r.attempt,
             'layout', r.layout,
             'headline', r.headline,
             'caption', r.caption,
             'design_url', r.design_url,
             'service_label', r.service_label,
             'city', r.city,
             'requested_by', v_user,
             'requested_by_name', v_name,
             'note', v_note,
             'requested_at', now())),
           status = 'needs_fix',
           fix_note = v_note,
           fix_requested_at = now(),
           pending_since = null,
           reminded_at = null,
           decided_by = v_user,
           decided_at = now()
     where id = p_post
    returning * into r;
    perform public._log_event(r.id, r.client_id, 'fix_requested', 'user:' || v_user::text,
      jsonb_build_object('attempt', r.attempt, 'note', v_note, 'tech_id', r.tech_id));
    return jsonb_build_object('action', 'fix', 'tech_id', r.tech_id);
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
