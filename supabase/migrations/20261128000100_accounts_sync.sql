-- StudyCompass protocol v1. Ownership is derived only from auth.uid().
-- Normal API roles can read their own rows, but all writes go through versioned RPCs.
create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;
create sequence if not exists public.study_sync_sequence;

create or replace function public.study_clean_text(value text) returns text
language sql immutable strict set search_path = '' as $$
  select normalize(pg_catalog.btrim(pg_catalog.replace(pg_catalog.replace(value, E'\r\n', E'\n'), E'\r', E'\n')), NFC)
$$;

create or replace function public.study_item_identity(value jsonb) returns jsonb
language sql immutable strict set search_path = '' as $$
  select case when value->>'kind' = 'card' then
    pg_catalog.jsonb_build_array('card', public.study_clean_text(value->>'term'), public.study_clean_text(value->>'definition'), public.study_clean_text(value->>'formula'))
  else pg_catalog.jsonb_build_array('mcq', public.study_clean_text(value->>'question'),
    (select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(o->>'id', public.study_clean_text(o->>'text')) order by o->>'id') from pg_catalog.jsonb_array_elements(value->'options') o),
    (select pg_catalog.jsonb_agg(a order by a) from pg_catalog.jsonb_array_elements_text(value->'correct') a)) end
$$;

do $$
declare kind text;
begin
  foreach kind in array array['subjects','lectures','decks','items','sessions','attempts','bookmarks','settings'] loop
    execute format('create table public.study_%I (
      owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
      id text not null check (length(id) between 1 and 200),
      data jsonb not null check (jsonb_typeof(data) = ''object'' and data->>''id'' = id),
      version bigint not null default 1 check (version between 1 and 9007199254740991),
      seq bigint not null default nextval(''public.study_sync_sequence''),
      updated_at timestamptz not null default now(),
      deleted boolean not null default false,
      primary key (owner_id, id)
    )', kind);
    execute format('alter table public.study_%I enable row level security', kind);
    execute format('create policy own_records on public.study_%I for all to authenticated using ((select auth.uid()) = owner_id) with check ((select auth.uid()) = owner_id)', kind);
    execute format('revoke all on public.study_%I from public, anon, authenticated', kind);
    execute format('grant select on public.study_%I to authenticated', kind);
    execute format('create index on public.study_%I (owner_id, seq)', kind);
    if kind <> 'bookmarks' then execute format('alter table public.study_%I add check (not deleted)', kind); end if;
  end loop;
end $$;

alter table public.study_lectures add column subject_id text generated always as (data->>'subjectId') stored not null;
alter table public.study_lectures add unique (owner_id, id, subject_id);
alter table public.study_lectures add foreign key (owner_id, subject_id) references public.study_subjects(owner_id,id) deferrable initially deferred;
alter table public.study_decks add column subject_id text generated always as (data->>'subjectId') stored not null;
alter table public.study_decks add column lecture_id text generated always as (data->>'lectureId') stored;
alter table public.study_decks add foreign key (owner_id, subject_id) references public.study_subjects(owner_id,id) deferrable initially deferred;
alter table public.study_decks add foreign key (owner_id, lecture_id, subject_id) references public.study_lectures(owner_id,id,subject_id) deferrable initially deferred;
alter table public.study_items add column deck_id text generated always as (data->>'deckId') stored not null;
alter table public.study_items add column content_key text generated always as (encode(extensions.digest(public.study_item_identity(data)::text, 'sha256'), 'hex')) stored;
alter table public.study_items add foreign key (owner_id, deck_id) references public.study_decks(owner_id,id) deferrable initially deferred;
alter table public.study_items add unique (owner_id, deck_id, content_key);
alter table public.study_attempts add column item_id text generated always as (data->>'itemId') stored not null;
alter table public.study_attempts add column session_id text generated always as (data->>'sessionId') stored not null;
alter table public.study_attempts add foreign key (owner_id,item_id) references public.study_items(owner_id,id) deferrable initially deferred;
alter table public.study_attempts add foreign key (owner_id,session_id) references public.study_sessions(owner_id,id) deferrable initially deferred;
alter table public.study_bookmarks add foreign key (owner_id,id) references public.study_items(owner_id,id) deferrable initially deferred;
alter table public.study_settings add check (id = 'preferences' and data->>'theme' in ('system','light','dark'));
create index on public.study_lectures(owner_id,subject_id);
create index on public.study_decks(owner_id,subject_id,lecture_id);
create index on public.study_items(owner_id,deck_id);
create index on public.study_attempts(owner_id,item_id,session_id);

create table public.study_session_items (
  owner_id uuid not null references auth.users(id) on delete cascade,
  session_id text not null,
  item_id text not null,
  primary key (owner_id,session_id,item_id),
  foreign key (owner_id,session_id) references public.study_sessions(owner_id,id) deferrable initially deferred,
  foreign key (owner_id,item_id) references public.study_items(owner_id,id) deferrable initially deferred
);
alter table public.study_session_items enable row level security;
create policy own_records on public.study_session_items for all to authenticated using ((select auth.uid()) = owner_id) with check ((select auth.uid()) = owner_id);
revoke all on public.study_session_items from public,anon,authenticated;
grant select on public.study_session_items to authenticated;
alter table public.study_attempts add foreign key (owner_id,session_id,item_id) references public.study_session_items(owner_id,session_id,item_id) deferrable initially deferred;

create table public.study_sync_receipts (
  owner_id uuid not null references auth.users(id) on delete cascade,
  op_id uuid not null,
  fingerprint text not null,
  entity text not null,
  record_id text not null,
  created_at timestamptz not null default now(),
  primary key (owner_id,op_id)
);
alter table public.study_sync_receipts enable row level security;
create policy own_records on public.study_sync_receipts for all to authenticated using ((select auth.uid()) = owner_id) with check ((select auth.uid()) = owner_id);
revoke all on public.study_sync_receipts from public,anon,authenticated;
revoke all on sequence public.study_sync_sequence from public,anon,authenticated;

create or replace function public.study_validate_payload(kind text, value jsonb) returns void
language plpgsql set search_path = '' as $$
declare option_ids text[]; answers text[]; at_value text; n integer;
begin
  if jsonb_typeof(value) <> 'object' or length(value->>'id') not between 1 and 200 then raise exception 'Invalid study record' using errcode='22023'; end if;
  if kind in ('subjects','lectures','decks') then
    if jsonb_typeof(value->'name') <> 'string' or length(btrim(value->>'name')) not between 1 and 100000 then raise exception 'Name is required' using errcode='22023'; end if;
  elsif kind = 'items' then
    if value->>'kind' = 'card' then
      if coalesce(length(btrim(value->>'term')),0) = 0 or coalesce(length(btrim(value->>'definition')),0) = 0 then raise exception 'Invalid vocabulary card' using errcode='22023'; end if;
    elsif value->>'kind' = 'mcq' then
      if coalesce(length(btrim(value->>'question')),0) = 0 or jsonb_typeof(value->'options') <> 'array' or jsonb_typeof(value->'correct') <> 'array' then raise exception 'Invalid question' using errcode='22023'; end if;
      select array_agg(o->>'id') into option_ids from jsonb_array_elements(value->'options') o;
      select array_agg(a) into answers from jsonb_array_elements_text(value->'correct') a;
      if coalesce(cardinality(option_ids),0) not between 2 and 4 or not (array['a','b'] <@ option_ids) or not (option_ids <@ array['a','b','c','d']) or cardinality(option_ids) <> (select count(distinct x) from unnest(option_ids) x)
        or coalesce(cardinality(answers),0) = 0 or not (answers <@ option_ids) or cardinality(answers) <> (select count(distinct x) from unnest(answers) x)
        or exists(select 1 from jsonb_array_elements(value->'options') o where coalesce(length(btrim(o->>'text')),0) = 0)
      then raise exception 'Invalid question options or answer references' using errcode='22023'; end if;
    else raise exception 'Unknown item kind' using errcode='22023'; end if;
  elsif kind = 'sessions' then
    if value->>'mode' not in ('quick','cards','exam') or value->>'status' not in ('active','complete') or jsonb_typeof(value->'queue') <> 'array' then raise exception 'Invalid session' using errcode='22023'; end if;
    n := jsonb_array_length(value->'queue');
    if n not between 1 and 100000 or (value->>'index')::integer < 0 or (value->>'index')::integer > n or (value->>'status' = 'active' and (value->>'index')::integer >= n) then raise exception 'Invalid session position' using errcode='22023'; end if;
  elsif kind = 'attempts' then
    if jsonb_typeof(value->'selected') <> 'array' or (value->>'score')::numeric not between 0 and 1 or (value->>'responseMs')::numeric < 0 or jsonb_typeof(value->'perfect') <> 'boolean' then raise exception 'Invalid attempt' using errcode='22023'; end if;
  elsif kind = 'settings' then
    if value->>'id' <> 'preferences' or value->>'theme' not in ('system','light','dark') then raise exception 'Invalid preferences' using errcode='22023'; end if;
  elsif kind <> 'bookmarks' then raise exception 'Unknown entity' using errcode='22023';
  end if;
  if kind in ('sessions','attempts') and value->>'policy' not in ('all-or-nothing','positive','penalised','legacy') then raise exception 'Invalid scoring policy' using errcode='22023'; end if;
  at_value := case when kind in ('items','decks') then value->>'createdAt' when kind in ('attempts','bookmarks') then value->>'at' when kind='sessions' then value->>'startedAt' else null end;
  if kind in ('items','decks','attempts','bookmarks','sessions') then
    if at_value is null or at_value !~ '^\d{4}-\d\d-\d\dT' then raise exception 'Invalid timestamp' using errcode='22023'; end if;
    perform at_value::timestamptz;
  end if;
end $$;

create or replace function public.study_cloud_record(kind text, value jsonb) returns jsonb
language sql immutable set search_path = '' as $$
  select jsonb_build_object('entity',kind,'id',value->>'id','version',(value->>'version')::bigint,'seq',value->>'seq',
    'data',case when (value->>'deleted')::boolean then 'null'::jsonb else value->'data' end)
$$;

create or replace function public.study_sync_pull(p_after bigint default 0, p_limit integer default 200) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare account uuid := auth.uid(); output jsonb;
begin
  if account is null then raise exception 'Authentication required' using errcode='28000'; end if;
  if p_after < 0 or p_limit not between 1 and 500 then raise exception 'Invalid cursor or page size' using errcode='22023'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(account::text,0));
  select coalesce(jsonb_agg(public.study_cloud_record(entity,row_data) order by seq),'[]'::jsonb) into output from (
    select * from (
      select 'subjects'::text entity, seq, to_jsonb(t) row_data from public.study_subjects t where owner_id=account and seq>p_after
      union all select 'lectures',seq,to_jsonb(t) from public.study_lectures t where owner_id=account and seq>p_after
      union all select 'decks',seq,to_jsonb(t) from public.study_decks t where owner_id=account and seq>p_after
      union all select 'items',seq,to_jsonb(t) from public.study_items t where owner_id=account and seq>p_after
      union all select 'sessions',seq,to_jsonb(t) from public.study_sessions t where owner_id=account and seq>p_after
      union all select 'attempts',seq,to_jsonb(t) from public.study_attempts t where owner_id=account and seq>p_after
      union all select 'bookmarks',seq,to_jsonb(t) from public.study_bookmarks t where owner_id=account and seq>p_after
      union all select 'settings',seq,to_jsonb(t) from public.study_settings t where owner_id=account and seq>p_after
    ) changes order by seq limit p_limit
  ) page;
  return output;
end $$;

create or replace function public.study_sync_push(p_operations jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare account uuid := auth.uid(); op jsonb; kind text; record_id text; op_id uuid; expected bigint;
  value jsonb; current_row jsonb; duplicate_row jsonb; deleted boolean; outcome text;
  output jsonb := '[]'::jsonb; fingerprint text; receipt public.study_sync_receipts%rowtype;
begin
  if account is null then raise exception 'Authentication required' using errcode='28000'; end if;
  if jsonb_typeof(p_operations) <> 'array' or jsonb_array_length(p_operations) not between 1 and 500 or pg_column_size(p_operations)>8388608 then raise exception 'Invalid sync batch' using errcode='22023'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(account::text,0));
  for op in select * from jsonb_array_elements(p_operations) loop
    if not (op ?& array['op_id','entity','id','base_version','data']) then raise exception 'Incomplete operation' using errcode='22023'; end if;
    kind := op->>'entity'; record_id := op->>'id'; op_id := (op->>'op_id')::uuid; expected := (op->>'base_version')::bigint; value := op->'data'; deleted := value='null'::jsonb;
    if kind not in ('subjects','lectures','decks','items','sessions','attempts','bookmarks','settings') or length(record_id) not between 1 and 200 or expected < 0 or (deleted and kind<>'bookmarks') then raise exception 'Invalid operation' using errcode='22023'; end if;
    if not deleted then
      if value->>'id' is distinct from record_id then raise exception 'Record ID mismatch' using errcode='22023'; end if;
      perform public.study_validate_payload(kind,value);
    end if;
    if kind='sessions' then value := jsonb_set(value,'{revision}','0'::jsonb); end if;
    fingerprint := encode(extensions.digest(op::text,'sha256'),'hex');
    select * into receipt from public.study_sync_receipts r where r.owner_id=account and r.op_id=study_sync_push.op_id;
    if found then
      if receipt.fingerprint <> fingerprint then raise exception 'Operation ID reused with different content' using errcode='22023'; end if;
      record_id := receipt.record_id;
    end if;
    execute format('select to_jsonb(t) from public.study_%I t where owner_id=$1 and id=$2',kind) into current_row using account,record_id;
    if receipt.op_id is not null then
      outcome := case when current_row is not null and ((current_row->>'deleted')::boolean=deleted) and (deleted or current_row->'data'=value) then case when receipt.record_id <> op->>'id' then 'duplicate' else 'unchanged' end else 'conflict' end;
    elsif current_row is not null and ((current_row->>'deleted')::boolean=deleted) and (deleted or current_row->'data'=value) then outcome := 'unchanged';
    elsif current_row is not null and ((current_row->>'version')::bigint<>expected or kind in ('items','attempts')) then outcome := 'conflict';
    elsif current_row is null and expected<>0 then raise exception 'Missing expected record version' using errcode='40001';
    else
      outcome := 'applied';
      if kind='items' then
        select to_jsonb(t) into duplicate_row from public.study_items t where owner_id=account and deck_id=value->>'deckId' and content_key=encode(extensions.digest(public.study_item_identity(value)::text,'sha256'),'hex');
        if duplicate_row is not null then current_row := duplicate_row; record_id := duplicate_row->>'id'; outcome := 'duplicate'; end if;
      end if;
      if outcome='applied' then
        if kind='sessions' and current_row is not null then
          if current_row->'data'->>'mode' <> value->>'mode' or current_row->'data'->>'policy' <> value->>'policy' or
            (select array_agg(x order by x) from (select distinct jsonb_array_elements_text(current_row->'data'->'queue') x) a) is distinct from
            (select array_agg(x order by x) from (select distinct jsonb_array_elements_text(value->'queue') x) a)
          then raise exception 'Session identity cannot change' using errcode='22023'; end if;
        end if;
        if deleted then value := coalesce(current_row->'data',jsonb_build_object('id',record_id,'at',to_char(now() at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))); end if;
        execute format('insert into public.study_%I as t(owner_id,id,data,deleted) values($1,$2,$3,$4)
          on conflict(owner_id,id) do update set data=excluded.data,deleted=excluded.deleted,version=t.version+1,seq=nextval(''public.study_sync_sequence''),updated_at=now() returning to_jsonb(t)',kind)
          into current_row using account,record_id,value,deleted;
        if kind='sessions' then
          insert into public.study_session_items(owner_id,session_id,item_id) select account,record_id,x from (select distinct jsonb_array_elements_text(value->'queue') x) ids on conflict do nothing;
        end if;
      end if;
    end if;
    if outcome<>'conflict' and receipt.op_id is null then
      insert into public.study_sync_receipts(owner_id,op_id,fingerprint,entity,record_id) values(account,op_id,fingerprint,kind,record_id);
    end if;
    output := output || jsonb_build_array(jsonb_build_object('opId',op_id,'status',outcome,'record',public.study_cloud_record(kind,current_row)));
    receipt := null; duplicate_row := null;
  end loop;
  return output;
end $$;

-- Definer functions have an empty search path and derive the owner internally.
-- Do not grant helper execution or direct table writes to browser roles.
do $$
declare fn record;
begin
  for fn in select p.oid::regprocedure signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname like 'study_%' loop
    execute format('revoke all on function %s from public,anon,authenticated',fn.signature);
  end loop;
end $$;
grant execute on function public.study_sync_pull(bigint,integer) to authenticated;
grant execute on function public.study_sync_push(jsonb) to authenticated;
