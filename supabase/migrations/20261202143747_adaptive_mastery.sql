-- Immutable evidence shares the existing account outbox, receipt and cursor protocol.
create table public.study_learning_events (
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  id text not null check (length(id) = 36),
  data jsonb not null check (jsonb_typeof(data) = 'object' and data->>'id' = id),
  item_id text generated always as (data->>'itemId') stored not null,
  version bigint not null default 1 check (version = 1),
  seq bigint not null default nextval('public.study_sync_sequence'),
  updated_at timestamptz not null default now(),
  deleted boolean not null default false check (not deleted),
  primary key (owner_id, id),
  foreign key (owner_id, item_id) references public.study_items(owner_id, id) deferrable initially deferred
);

alter table public.study_learning_events enable row level security;
create policy own_records on public.study_learning_events for all to authenticated
  using ((select auth.uid()) = owner_id) with check ((select auth.uid()) = owner_id);
revoke all on public.study_learning_events from public, anon, authenticated;
grant select on public.study_learning_events to authenticated;
create index on public.study_learning_events(owner_id, seq);
create index on public.study_learning_events(owner_id, item_id);

create function public.study_validate_learning_event(value jsonb) returns void
language plpgsql set search_path = '' as $$
declare kind text := value->>'kind';
begin
  if jsonb_typeof(value) is distinct from 'object'
    or coalesce(value->>'id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
    or jsonb_typeof(value->'itemId') is distinct from 'string' or length(value->>'itemId') not between 1 and 200
    or jsonb_typeof(value->'encounter') is distinct from 'string' or length(value->>'encounter') not between 1 and 2048
    or jsonb_typeof(value->'at') is distinct from 'string'
    or value->>'at' !~ '^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?(Z|[+-]\d\d:\d\d)$'
    or coalesce(kind, '') not in ('view','reveal','hint','recall')
    then raise exception 'Invalid learning event' using errcode='22023'; end if;
  perform (value->>'at')::timestamptz;
  if (kind = 'view' and jsonb_typeof(value->'flashcard') is distinct from 'boolean')
    or (kind in ('hint','recall') and (jsonb_typeof(value->'ordinal') is distinct from 'number' or value->>'ordinal' !~ '^[1-4]$'))
    or (kind in ('reveal','recall') and (jsonb_typeof(value->'elapsedMs') is distinct from 'number'
      or value->>'elapsedMs' !~ '^\d{1,16}$' or (value->>'elapsedMs')::numeric > 9007199254740991))
    or (kind = 'recall' and (jsonb_typeof(value->'correct') is distinct from 'boolean'
      or jsonb_typeof(value->'hints') is distinct from 'number' or value->>'hints' !~ '^[0-4]$'
      or jsonb_typeof(value->'choices') is distinct from 'number' or value->>'choices' !~ '^[0234]$'
      or not (value ? 'selfRating') or (value->'selfRating' <> 'null'::jsonb
        and coalesce(value->>'selfRating', '') not in ('again','hard','good','easy'))))
    then raise exception 'Invalid learning evidence' using errcode='22023'; end if;
end $$;
revoke all on function public.study_validate_learning_event(jsonb) from public, anon, authenticated;

-- An opt-in overload preserves the existing feed for previously installed clients.
create function public.study_sync_pull(p_after bigint, p_limit integer, p_learning boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare account uuid := auth.uid(); base jsonb; output jsonb;
begin
  -- The base function authenticates, validates arguments and holds the shared
  -- account lock until commit, including while both streams are read.
  base := public.study_sync_pull(p_after, p_limit);
  if p_learning is distinct from true then return base; end if;
  select coalesce(jsonb_agg(change order by seq), '[]'::jsonb) into output from (
    select * from (
      select (change->>'seq')::bigint seq, change from jsonb_array_elements(base) change
      union all
      select seq, public.study_cloud_record('learning_events', to_jsonb(event))
      from (select * from public.study_learning_events where owner_id=account and seq>p_after order by seq limit p_limit) event
    ) changes order by seq limit p_limit
  ) page;
  return output;
end $$;
revoke all on function public.study_sync_pull(bigint,integer,boolean) from public, anon, authenticated;
grant execute on function public.study_sync_pull(bigint,integer,boolean) to authenticated;

-- Validate the new session metadata against the authored answer mapping.
create function public.study_validate_practice_state() returns trigger
language plpgsql set search_path = '' as $$
declare hints jsonb := new.data->'choiceHints'; correct jsonb;
begin
  if new.data ? 'practiceOrder' and (
    coalesce(new.data->>'practiceOrder','') not in ('adaptive','unrestricted')
    or (new.data->>'mode' <> 'quick' and new.data->'exercise'->>'type' is distinct from 'vocabulary-practice')
  ) then raise exception 'Invalid practice ordering' using errcode='22023'; end if;
  if hints is not null then
    if jsonb_typeof(hints) is distinct from 'array' or new.data->>'mode'<>'quick' or new.data->>'status'<>'active'
      then raise exception 'Invalid question hints' using errcode='22023'; end if;
    select data->'correct' into correct from public.study_items
      where owner_id=new.owner_id and id=new.data->'queue'->>((new.data->>'index')::integer);
    if correct is null or jsonb_array_length(hints) not between 1 and 3
      or not (hints <@ (new.data->'optionOrder'))
      or jsonb_array_length(hints)<>(select count(distinct id) from jsonb_array_elements_text(hints) ids(id))
      or exists(select 1 from jsonb_array_elements_text(hints) ids(id) where correct ? id or new.data->'selected' ? id)
      then raise exception 'Invalid question hints' using errcode='22023'; end if;
  end if;
  return new;
end $$;
revoke all on function public.study_validate_practice_state() from public, anon, authenticated;
create constraint trigger study_practice_integrity after insert or update on public.study_sessions
  deferrable initially deferred for each row execute function public.study_validate_practice_state();

-- Adaptive vocabulary may requeue a missed card within the original membership.
create or replace function public.study_validate_vocabulary_payload(kind text, value jsonb) returns void
language plpgsql set search_path='' as $$
declare config jsonb; field text; n integer;
begin
  perform public.study_validate_base_payload(kind, value);
  if kind='subjects' and value ? 'language' then
    config := value->'language';
    if jsonb_typeof(config) is distinct from 'object' then raise exception 'Invalid language settings' using errcode='22023'; end if;
    foreach field in array array['targetLocale','referenceLocale'] loop
      if jsonb_typeof(config->field) is distinct from 'string' or length(config->>field)>63
        or (config->>field) collate "C" !~ '^[A-Za-z]{2,8}(-[A-Za-z0-9]{1,8})*$'
        then raise exception 'Invalid language tag' using errcode='22023'; end if;
    end loop;
  elsif kind='sessions' then
    if value->'filter' ? 'category' and (value->'filter'->>'category' is null or value->'filter'->>'category' not in ('languages','subjects')) then
      raise exception 'Invalid learning category' using errcode='22023';
    end if;
    if value ? 'exercise' then
      config := value->'exercise';
      if jsonb_typeof(config) is distinct from 'object'
        or coalesce(config->>'type','') not in ('translation-cards','typed-translation','flashcard-review','vocabulary-practice')
        or coalesce(config->>'direction','') not in ('target-first','reference-first')
        or value->'filter'->>'category' is distinct from 'languages' or value->>'mode'<>'cards'
        or (config->>'type'='typed-translation' and (value->>'revealed')::boolean)
        then raise exception 'Invalid translation exercise state' using errcode='22023'; end if;
    end if;
    if config->>'type'='vocabulary-practice' then
      if config->>'direction'<>'target-first' or value->>'policy'<>'all-or-nothing' or (value->>'revealed')::boolean
        or (value->>'practiceOrder' is distinct from 'adaptive'
          and jsonb_array_length(value->'queue')<>(select count(distinct q) from jsonb_array_elements_text(value->'queue') q))
        then raise exception 'Invalid vocabulary practice session' using errcode='22023'; end if;
      if value->>'status'='active' then
        if jsonb_typeof(value->'vocabularyOptions') is distinct from 'array' then raise exception 'Missing vocabulary options' using errcode='22023'; end if;
        n:=jsonb_array_length(value->'vocabularyOptions');
        if n not between 1 and 4 or n<>(select count(distinct o) from jsonb_array_elements_text(value->'vocabularyOptions') o)
          or exists(select 1 from jsonb_array_elements(value->'vocabularyOptions') o where jsonb_typeof(o)<>'string' or length(o #>> '{}') not between 1 and 200)
          or value->'vocabularyOptions'->>0 is distinct from value->'queue'->>((value->>'index')::integer)
          or jsonb_array_length(value->'optionOrder')<>n
          or exists(select 1 from unnest((array['a','b','c','d'])[1:n]) a where not (value->'optionOrder' ? a))
          or not ((value->'selected') <@ (value->'optionOrder'))
          or (value->'selected' ? 'a')<>(value->>'answered')::boolean
          or ((value->>'answered')::boolean and value->'selected'->>-1<>'a')
          then raise exception 'Invalid vocabulary answer mapping' using errcode='22023'; end if;
      elsif value ? 'vocabularyOptions' or value->'selected'<>'[]'::jsonb or value->'optionOrder'<>'[]'::jsonb
        or (value->>'answered')::boolean or (value->>'index')::integer<>jsonb_array_length(value->'queue')
        then raise exception 'Invalid completed vocabulary practice' using errcode='22023'; end if;
    elsif value ? 'vocabularyOptions' or (value ? 'exercise' and (value->'selected'<>'[]'::jsonb or value->'optionOrder'<>'[]'::jsonb)) then
      raise exception 'Invalid translation exercise options' using errcode='22023';
    end if;
  elsif kind='attempts' then
    if value ? 'typedAnswer' and (jsonb_typeof(value->'typedAnswer') is distinct from 'string' or length(value->>'typedAnswer')>100000) then
      raise exception 'Invalid typed answer' using errcode='22023';
    end if;
    if value ? 'vocabulary' then
      config:=value->'vocabulary';
      if jsonb_typeof(config) is distinct from 'object' or jsonb_typeof(config->'firstAttempt') is distinct from 'boolean'
        or jsonb_typeof(config->'optionId') is distinct from 'string' or length(config->>'optionId') not between 1 and 200
        or value ? 'typedAnswer' or value->'recall'<>'null'::jsonb or jsonb_array_length(value->'selected')<>1
        then raise exception 'Invalid vocabulary attempt' using errcode='22023'; end if;
    end if;
  elsif kind='settings' and value ? 'autoPronounce' and jsonb_typeof(value->'autoPronounce') is distinct from 'boolean' then
    raise exception 'Invalid pronunciation setting' using errcode='22023';
  end if;
end $$;
revoke all on function public.study_validate_vocabulary_payload(text,jsonb) from public,anon,authenticated;

-- Extend the same versioned writer and immutable-record conflict policy.
create or replace function public.study_sync_push(p_operations jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare account uuid := auth.uid(); op jsonb; kind text; record_id text; request_id uuid; expected bigint;
  value jsonb; current_row jsonb; duplicate_row jsonb; deleted boolean; outcome text;
  output jsonb := '[]'::jsonb; fingerprint text; receipt public.study_sync_receipts%rowtype;
begin
  if account is null then raise exception 'Authentication required' using errcode='28000'; end if;
  if p_operations is null or jsonb_typeof(p_operations) is distinct from 'array' or jsonb_array_length(p_operations) not between 1 and 500 or pg_column_size(p_operations)>8388608 then raise exception 'Invalid sync batch' using errcode='22023'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(account::text,0));
  for op in select * from jsonb_array_elements(p_operations) loop
    if not (op ?& array['op_id','entity','id','base_version','data']) then raise exception 'Incomplete operation' using errcode='22023'; end if;
    if jsonb_typeof(op->'op_id') is distinct from 'string' or jsonb_typeof(op->'entity') is distinct from 'string' or jsonb_typeof(op->'id') is distinct from 'string' or jsonb_typeof(op->'base_version') is distinct from 'number' then raise exception 'Invalid operation field types' using errcode='22023'; end if;
    if (op->>'base_version')::numeric <> trunc((op->>'base_version')::numeric) or (op->>'base_version')::numeric not between 0 and 9007199254740991 then raise exception 'Invalid base version' using errcode='22023'; end if;
    kind := op->>'entity'; record_id := op->>'id'; request_id := (op->>'op_id')::uuid; expected := (op->>'base_version')::bigint; value := op->'data'; deleted := value='null'::jsonb;
    if kind not in ('subjects','lectures','decks','items','sessions','attempts','bookmarks','settings','learning_events') or length(record_id) not between 1 and 200 or expected < 0 or (deleted and kind<>'bookmarks') then raise exception 'Invalid operation' using errcode='22023'; end if;
    if not deleted then
      if value->>'id' is distinct from record_id then raise exception 'Record ID mismatch' using errcode='22023'; end if;
      if kind='learning_events' then perform public.study_validate_learning_event(value);
      else perform public.study_validate_payload(kind,value); end if;
    end if;
    if kind='sessions' then value := jsonb_set(value,'{revision}','0'::jsonb); end if;
    fingerprint := encode(extensions.digest(op::text,'sha256'),'hex');
    select * into receipt from public.study_sync_receipts r where r.owner_id=account and r.op_id=request_id;
    if found then
      if receipt.fingerprint <> fingerprint then raise exception 'Operation ID reused with different content' using errcode='22023'; end if;
      record_id := receipt.record_id;
    end if;
    execute format('select to_jsonb(t) from public.study_%I t where owner_id=$1 and id=$2',kind) into current_row using account,record_id;
    if receipt.op_id is not null then
      outcome := case when current_row is not null and ((current_row->>'deleted')::boolean=deleted) and (deleted or current_row->'data'=value) then case when receipt.record_id <> op->>'id' then 'duplicate' else 'unchanged' end else 'conflict' end;
    elsif current_row is not null and ((current_row->>'deleted')::boolean=deleted) and (deleted or current_row->'data'=value) then outcome := 'unchanged';
    elsif current_row is not null and ((current_row->>'version')::bigint<>expected or kind in ('items','attempts','learning_events')) then outcome := 'conflict';
    elsif current_row is null and expected<>0 then raise exception 'Missing expected record version' using errcode='40001';
    else
      outcome := 'applied';
      if kind='items' then
        select to_jsonb(t) into duplicate_row from public.study_items t where owner_id=account and deck_id=value->>'deckId' and content_key=encode(extensions.digest(public.study_item_identity(value)::text,'sha256'),'hex') and public.study_item_identity(t.data)=public.study_item_identity(value);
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
      insert into public.study_sync_receipts(owner_id,op_id,fingerprint,entity,record_id) values(account,request_id,fingerprint,kind,record_id);
    end if;
    output := output || jsonb_build_array(jsonb_build_object('opId',request_id,'status',outcome,'record',public.study_cloud_record(kind,current_row)));
    receipt := null; duplicate_row := null;
  end loop;
  return output;
end $$;
