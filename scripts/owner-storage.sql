create function public.vitalis_storage_bytes() returns bigint
language sql stable security invoker set search_path = ''
as $$
  select pg_catalog.pg_database_size(pg_catalog.current_database())
  where (auth.jwt()->>'aal') = 'aal2'
    and exists (select 1 from public.app_owner where user_id = auth.uid())
$$;
revoke all on function public.vitalis_storage_bytes() from public, anon, authenticated;
grant execute on function public.vitalis_storage_bytes() to authenticated;
