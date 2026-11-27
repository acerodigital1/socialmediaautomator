-- Phase 4: live "days without a post" tiles. Realtime applies RLS, so approvers only receive
-- their own client's rows.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1 from pg_publication_tables
        where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'platform_status'
     ) then
    alter publication supabase_realtime add table public.platform_status;
  end if;
end;
$$;
