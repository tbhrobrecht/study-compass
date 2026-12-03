-- Read-only schema/permission checks. Safe to share these boolean results.
-- Run as the project owner in SQL Editor after the bootstrap has succeeded.
with owned as (
  select c.oid,c.relname,c.relrowsecurity from pg_class c join pg_namespace n on n.oid=c.relnamespace
  where n.nspname='public' and c.relname=any(array['study_subjects','study_lectures','study_decks','study_items','study_sessions','study_attempts','study_bookmarks','study_settings','study_session_items','study_sync_receipts','study_learning_events'])
), checks as (
  select 'Eleven tables have RLS enabled' gate, count(*)=11 and bool_and(relrowsecurity) passed from owned
  union all select 'Anonymous roles cannot read or write study tables',count(*)=11 and bool_and(not has_table_privilege('anon',oid,'SELECT,INSERT,UPDATE,DELETE')) from owned
  union all select 'Authenticated roles cannot bypass versioned writes',count(*)=11 and bool_and(not has_table_privilege('authenticated',oid,'INSERT,UPDATE,DELETE')) from owned
  union all select 'Ownership policies use auth.uid in both directions',count(*)=11 and bool_and(qual like '%auth.uid()%' and with_check like '%auth.uid()%') from pg_policies where schemaname='public' and tablename in(select relname from owned)
  union all select 'Every owned table cascades deletion from Auth',count(distinct conrelid)=11 from pg_constraint where contype='f' and confrelid='auth.users'::regclass and confdeltype='c' and conrelid in(select oid from owned)
  union all select 'Relational foreign keys are present',count(*)>=10 from pg_constraint where contype='f' and confrelid in(select oid from owned)
  union all select 'Only authenticated users can execute sync RPCs',bool_and(has_function_privilege('authenticated',signature,'EXECUTE') and not has_function_privilege('anon',signature,'EXECUTE')) from (values('public.study_sync_pull(bigint,integer)'),('public.study_sync_push(jsonb)'),('public.study_sync_pull(bigint,integer,boolean)'),('public.study_sync_pull(bigint,integer,boolean,boolean)'))f(signature)
  union all select 'Sync definer functions have an empty search path',count(*)=4 and bool_and(prosecdef and 'search_path=""'=any(proconfig)) from pg_proc where oid in('public.study_sync_pull(bigint,integer)'::regprocedure,'public.study_sync_push(jsonb)'::regprocedure,'public.study_sync_pull(bigint,integer,boolean)'::regprocedure,'public.study_sync_pull(bigint,integer,boolean,boolean)'::regprocedure)
  union all select 'Private helpers are not executable by browser roles',bool_and(not has_function_privilege('anon',p.oid,'EXECUTE') and not has_function_privilege('authenticated',p.oid,'EXECUTE')) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname like 'study_%' and p.proname not in('study_sync_push','study_sync_pull')
  union all select 'Production RPC argument guards are installed',position('p_after is null' in pg_get_functiondef('public.study_sync_pull(bigint,integer,boolean,boolean)'::regprocedure))>0 and position('p_operations is null' in pg_get_functiondef('public.study_sync_push(jsonb)'::regprocedure))>0
)
select gate,case when passed is true then 'PASS' else 'FAIL' end result from checks order by gate;
