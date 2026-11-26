-- Social Autopilot: storage buckets (brief §5.2) and Realtime (§8.2 live updates)
--
-- No policies are added on storage.objects for these buckets, so browser roles can't list
-- or read them through the API:
--   * uploads (private): techs upload via signed upload URLs created by the server; reads
--     are signed URLs (1 hour) created by the server.
--   * designs (public): objects are readable by direct public URL (Instagram needs this),
--     but the bucket can't be listed because there's no SELECT policy.
--   * brand (private): read by the render route with the service role.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('uploads', 'uploads', false, 15728640,
     array['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif']),
  ('designs', 'designs', true, 3145728,
     array['image/jpeg']),
  ('brand', 'brand', false, 10485760, null)
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- Realtime: approver views subscribe to posts changes. Realtime applies RLS, so each
-- approver only receives their own client's rows.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (
      select 1 from pg_publication_tables
       where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'posts'
    ) then
      alter publication supabase_realtime add table public.posts;
    end if;
  end if;
end;
$$;
