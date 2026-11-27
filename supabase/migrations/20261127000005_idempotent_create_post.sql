-- Phase 3: make tech uploads idempotent.
-- The phone's offline queue retries "create post" after a lost response, so the same photo
-- must never create two posts. A photo path is unique per upload (it contains a UUID).

create unique index posts_photo_path_unique on public.posts (photo_path);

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
  on conflict (photo_path) do nothing
  returning * into r;

  if not found then
    -- Retry of an earlier request: return the existing post (no second event).
    select * into r from public.posts where photo_path = trim(p_photo_path);
    if r.client_id <> p_client then
      raise exception 'forbidden: photo belongs to another client' using errcode = '42501';
    end if;
    return r;
  end if;

  perform public._log_event(
    r.id, r.client_id, 'queued',
    case when p_tech is null then 'system' else 'tech:' || p_tech::text end,
    jsonb_build_object('service', r.service_label, 'city', r.city)
  );
  return r;
end;
$$;

revoke execute on function public.create_post(uuid, uuid, text, text, text, text) from public, anon, authenticated;
grant execute on function public.create_post(uuid, uuid, text, text, text, text) to service_role;
