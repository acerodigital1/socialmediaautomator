-- decide_post gains a third decision, FIX (send back to the technician), and submit_fix lets the
-- technician send it back for a fresh design. Everything else in decide_post is unchanged.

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

-- ---------------------------------------------------------------------------
-- submit_fix   (service role; called by POST /api/tech/posts/:id/fix as the post's technician)
-- needs_fix → queued, with the new photo/service/city. The post keeps its place in the queue
-- (created_at) and starts again from version 1; the history keeps what was fixed.
-- ---------------------------------------------------------------------------
create or replace function public.submit_fix(
  p_post uuid,
  p_tech uuid,
  p_photo_path text default null,
  p_service_label text default null,
  p_service_short text default null,
  p_city text default null,
  p_note text default null,
  p_actor text default null
)
returns public.posts
language plpgsql
security definer
set search_path = ''
as $$
declare
  r       public.posts;
  v_note  text := public._clean(p_note);
  v_photo text := public._clean(p_photo_path);
  v_svc   text := public._clean(p_service_label);
  v_short text := public._clean(p_service_short);
  v_city  text := public._clean(p_city);
begin
  r := public._lock_post(p_post);
  if r.tech_id is distinct from p_tech then
    raise exception 'forbidden: not your post' using errcode = '42501';
  end if;
  if r.status <> 'needs_fix' then
    raise exception 'invalid_state: post is %, expected needs_fix', r.status using errcode = 'P0001';
  end if;
  if v_note is not null and length(v_note) > 1000 then
    raise exception 'invalid_input: note is longer than 1000 characters' using errcode = '22023';
  end if;
  if (v_svc is null) <> (v_short is null) then
    raise exception 'invalid_input: service label and short name go together' using errcode = '22023';
  end if;
  if v_photo is null and v_svc is null and v_city is null and v_note is null then
    raise exception 'invalid_input: change the photo, service or city, or add a note' using errcode = '22023';
  end if;

  update public.posts
     set history = history || jsonb_build_array(jsonb_build_object(
           'kind', 'fix_submitted',
           'tech_id', p_tech,
           'tech_name', r.tech_name,
           'note', v_note,
           'request_note', r.fix_note,
           'new_photo', v_photo is not null,
           'service_before', case when v_svc is not null and v_svc <> r.service_label then r.service_label end,
           'service_after', case when v_svc is not null and v_svc <> r.service_label then v_svc end,
           'city_before', case when v_city is not null and v_city <> r.city then r.city end,
           'city_after', case when v_city is not null and v_city <> r.city then v_city end,
           'submitted_at', now())),
         photo_path = coalesce(v_photo, photo_path),
         service_label = coalesce(v_svc, service_label),
         service_short = coalesce(v_short, service_short),
         city = coalesce(v_city, city),
         status = 'queued',
         attempt = 0,
         layout = 'A',
         fix_note = null,
         reject_note = null,
         headline = null, badge = null, caption = null, hashtags = null, alt_text = null,
         design_path = null, design_url = null, design_rendered_at = null,
         gen_started_at = null, pending_since = null, reminded_at = null,
         decided_by = null, decided_at = null, error = null
   where id = p_post
  returning * into r;

  perform public._log_event(r.id, r.client_id, 'fix_submitted', coalesce(p_actor, 'tech:' || p_tech::text),
    jsonb_build_object('new_photo', v_photo is not null, 'note', v_note));
  return r;
end;
$$;

revoke execute on function public.submit_fix(uuid, uuid, text, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.submit_fix(uuid, uuid, text, text, text, text, text, text) to service_role;
