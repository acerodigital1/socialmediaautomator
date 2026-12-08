-- The technician's fix edits the post itself: a new photo and/or the caption text (layout,
-- headline and hashtags stay). The copy is kept, so there's no new AI round:
--   caption or note only → straight back to pending_approval (same version, same design)
--   new photo            → 'generating' with the copy kept; the app re-renders the design in the
--                          same layout and then calls mark_pending.
-- Replaces 000009's submit_fix (which changed service/city and re-queued for new AI copy).

drop function if exists public.submit_fix(uuid, uuid, text, text, text, text, text, text);

create or replace function public.submit_fix(
  p_post uuid,
  p_tech uuid,
  p_photo_path text default null,
  p_caption text default null,
  p_note text default null,
  p_actor text default null
)
returns public.posts
language plpgsql
security definer
set search_path = ''
as $$
declare
  r          public.posts;
  v_photo    text := public._clean(p_photo_path);
  v_caption  text := public._clean(p_caption);
  v_note     text := public._clean(p_note);
  v_new_cap  boolean;
begin
  r := public._lock_post(p_post);
  if r.tech_id is distinct from p_tech then
    raise exception 'forbidden: not your post' using errcode = '42501';
  end if;
  if r.status <> 'needs_fix' then
    raise exception 'invalid_state: post is %, expected needs_fix', r.status using errcode = 'P0001';
  end if;
  if v_caption is not null and length(v_caption) > 2200 then
    raise exception 'invalid_input: caption is longer than 2200 characters' using errcode = '22023';
  end if;
  if v_note is not null and length(v_note) > 1000 then
    raise exception 'invalid_input: note is longer than 1000 characters' using errcode = '22023';
  end if;
  v_new_cap := v_caption is not null and v_caption is distinct from r.caption;
  if v_photo is null and not v_new_cap and v_note is null then
    raise exception 'invalid_input: change the photo or the caption, or add a note' using errcode = '22023';
  end if;

  update public.posts
     set history = history || jsonb_build_array(jsonb_build_object(
           'kind', 'fix_submitted',
           'tech_id', p_tech,
           'tech_name', r.tech_name,
           'note', v_note,
           'request_note', r.fix_note,
           'new_photo', v_photo is not null,
           'caption_before', case when v_new_cap then r.caption end,
           'caption_after', case when v_new_cap then v_caption end,
           'design_before', r.design_url,
           'submitted_at', now())),
         photo_path = coalesce(v_photo, photo_path),
         caption = case when v_new_cap then v_caption else caption end,
         fix_note = null,
         decided_by = null,
         decided_at = null,
         error = null,
         reminded_at = null,
         status = case when v_photo is not null then 'generating'::public.post_status
                       else 'pending_approval'::public.post_status end,
         gen_started_at = case when v_photo is not null then now() else gen_started_at end,
         pending_since = case when v_photo is not null then null else now() end
   where id = p_post
  returning * into r;

  perform public._log_event(r.id, r.client_id, 'fix_submitted', coalesce(p_actor, 'tech:' || p_tech::text),
    jsonb_build_object('new_photo', v_photo is not null, 'caption_edited', v_new_cap, 'note', v_note));
  if r.status = 'pending_approval' then
    perform public._log_event(r.id, r.client_id, 'pending_approval', 'system',
      jsonb_build_object('attempt', r.attempt, 'after', 'fix'));
  end if;
  return r;
end;
$$;

revoke execute on function public.submit_fix(uuid, uuid, text, text, text, text) from public, anon, authenticated;
grant execute on function public.submit_fix(uuid, uuid, text, text, text, text) to service_role;
