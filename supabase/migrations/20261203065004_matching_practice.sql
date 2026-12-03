-- Validate the round snapshot before the existing owner and item bindings run.
create or replace function public.study_validate_matching_payload(value jsonb) returns void
language plpgsql set search_path='' as $$
declare round_data jsonb := value->'matching'; move jsonb; board jsonb := value->'queue';
  term_id text; definition_id text; n integer := jsonb_array_length(board);
  resolved text[] := array[]::text[]; tried jsonb := '[]'::jsonb; edge jsonb;
begin
  if jsonb_typeof(round_data) is distinct from 'object'
    or jsonb_typeof(round_data->'definitions') is distinct from 'array'
    or jsonb_typeof(round_data->'moves') is distinct from 'array'
    or value->'exercise'->>'direction' is distinct from 'target-first'
    or value->>'mode' <> 'cards' or value->>'policy' <> 'all-or-nothing'
    or value->'filter'->>'deckId' = ''
    or coalesce(value->'filter'->>'category','') not in ('languages','subjects')
    or value->'deadline' <> 'null'::jsonb or (value->>'answered')::boolean or (value->>'revealed')::boolean
    or value->'selected' <> '[]'::jsonb or value->'optionOrder' <> '[]'::jsonb
    or value ?| array['choiceHints','typedHints','vocabularyHints','vocabularyOptions','practiceOrder']
    or jsonb_typeof(round_data->'elapsedMs') is distinct from 'number'
    or round_data->>'elapsedMs' !~ '^\d{1,16}$' or (round_data->>'elapsedMs')::numeric > 9007199254740991
    or jsonb_typeof(round_data->'difficulty') is distinct from 'number' or round_data->>'difficulty' !~ '^[0-3]$'
    or coalesce(round_data->>'reading','') not in ('short','long')
    or jsonb_typeof(round_data->'interrupted') is distinct from 'boolean'
    then raise exception 'Invalid matching state' using errcode='22023'; end if;
  if n not between 2 and 8 or n <> (select count(distinct id) from jsonb_array_elements_text(board) ids(id))
    or jsonb_array_length(round_data->'definitions') <> n or not (board <@ (round_data->'definitions'))
    or jsonb_array_length(round_data->'moves') > n*n
    then raise exception 'Invalid matching board' using errcode='22023'; end if;
  for move in select * from jsonb_array_elements(round_data->'moves') loop
    term_id := move->>'term';
    definition_id := move->>'definition';
    edge := jsonb_build_object('term', term_id, 'definition', definition_id);
    if jsonb_typeof(move->'term') is distinct from 'string' or jsonb_typeof(move->'definition') is distinct from 'string'
      or coalesce(move->>'first','') not in ('term','definition')
      or not (board ? term_id) or not (board ? definition_id)
      or term_id = any(resolved) or definition_id = any(resolved)
      or tried @> jsonb_build_array(edge)
      then raise exception 'Invalid matching move' using errcode='22023'; end if;
    tried := tried || jsonb_build_array(edge);
    if term_id = definition_id then resolved := array_append(resolved, term_id); end if;
  end loop;
  if (value->>'status'='complete') <> (cardinality(resolved)=n)
    or (value->>'index')::integer <> (case when value->>'status'='complete' then n else 0 end)
    then raise exception 'Invalid matching result' using errcode='22023'; end if;
end $$;
revoke all on function public.study_validate_matching_payload(jsonb) from public,anon,authenticated;

create or replace function public.study_validate_payload(kind text, value jsonb) returns void
language plpgsql set search_path='' as $$
declare hints jsonb; eliminated jsonb; n integer;
begin
  if kind='sessions' and (value ? 'matching' or value->'exercise'->>'type'='matching') then
    if value->'exercise'->>'type' is distinct from 'matching' then
      raise exception 'Missing matching exercise' using errcode='22023';
    end if;
    perform public.study_validate_vocabulary_payload(kind, value - 'exercise');
    perform public.study_validate_matching_payload(value);
    return;
  end if;
  perform public.study_validate_vocabulary_payload(kind, value);
  if kind='sessions' and value ? 'vocabularyHints' then
    hints:=value->'vocabularyHints';
    eliminated:=hints->'eliminated';
    if value->'exercise'->>'type' is distinct from 'vocabulary-practice'
      or value->>'status' is distinct from 'active'
      or jsonb_typeof(hints) is distinct from 'object'
      or jsonb_typeof(eliminated) is distinct from 'array' then
      raise exception 'Invalid vocabulary hints' using errcode='22023';
    end if;
    n:=jsonb_array_length(eliminated);
    if jsonb_array_length(value->'vocabularyOptions')<2 or n>3
      or n<>(select count(distinct id) from jsonb_array_elements_text(eliminated) as eliminated_ids(id))
      or not (eliminated <@ (value->'optionOrder'))
      or eliminated ? 'a'
      or exists(select 1 from jsonb_array_elements_text(eliminated) as eliminated_ids(id) where value->'selected' ? id)
      or (hints ? 'example' and (jsonb_typeof(hints->'example') is distinct from 'string'
        or length(hints->>'example')>180 or length(public.study_clean_text(hints->>'example'))=0))
      or (n=0 and not (hints ? 'example')) then
      raise exception 'Invalid vocabulary hints' using errcode='22023';
    end if;
  elsif kind='attempts' and value->'vocabulary' ? 'hints' then
    hints:=value->'vocabulary'->'hints';
    if jsonb_typeof(hints) is distinct from 'object'
      or jsonb_typeof(hints->'used') is distinct from 'number'
      or jsonb_typeof(hints->'limit') is distinct from 'number'
      or coalesce(hints->>'used','') !~ '^[0-4]$'
      or coalesce(hints->>'limit','') !~ '^[1-4]$' then
      raise exception 'Invalid vocabulary hint usage' using errcode='22023';
    end if;
    if (hints->>'used')::integer>(hints->>'limit')::integer
      or ((hints->>'limit')::integer=4 and (hints->>'used')::integer=0) then
      raise exception 'Invalid vocabulary hint usage' using errcode='22023';
    end if;
  end if;
end $$;
revoke all on function public.study_validate_payload(text,jsonb) from public,anon,authenticated;

create or replace function public.study_validate_learning_event(value jsonb) returns void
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
  if value ? 'matchingChoices' and (
    kind <> 'recall' or jsonb_typeof(value->'matchingChoices') is distinct from 'number'
    or value->>'matchingChoices' !~ '^[1-8]$'
    or value->'choices' is distinct from '0'::jsonb or value->'hints' is distinct from '0'::jsonb
    or value->'elapsedMs' is distinct from '0'::jsonb or value->'selfRating' is distinct from 'null'::jsonb
    or value->>'ordinal' not in ('1','2'))
    then raise exception 'Invalid matching evidence' using errcode='22023'; end if;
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

-- Filter before page limits so old clients advance through familiar records.
-- Upgraded clients replay once with Matching enabled.
create or replace function public.study_sync_pull(p_after bigint, p_limit integer, p_learning boolean, p_matching boolean) returns jsonb
language plpgsql security definer set search_path='' as $$
declare account uuid := auth.uid(); output jsonb;
begin
  if account is null then raise exception 'Authentication required' using errcode='28000'; end if;
  if p_after is null or p_limit is null or p_after < 0 or p_limit not between 1 and 500 then
    raise exception 'Invalid cursor or page size' using errcode='22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(account::text,0));
  select coalesce(jsonb_agg(public.study_cloud_record(entity,row_data) order by seq),'[]'::jsonb) into output from (
    select * from (
      select 'subjects'::text entity, seq, to_jsonb(t) row_data from public.study_subjects t where owner_id=account and seq>p_after
      union all select 'lectures',seq,to_jsonb(t) from public.study_lectures t where owner_id=account and seq>p_after
      union all select 'decks',seq,to_jsonb(t) from public.study_decks t where owner_id=account and seq>p_after
      union all select 'items',seq,to_jsonb(t) from public.study_items t where owner_id=account and seq>p_after
      union all select 'sessions',seq,to_jsonb(t) from public.study_sessions t where owner_id=account and seq>p_after
        and (p_matching is true or not (data ? 'matching'))
      union all select 'attempts',seq,to_jsonb(t) from public.study_attempts t where owner_id=account and seq>p_after
      union all select 'bookmarks',seq,to_jsonb(t) from public.study_bookmarks t where owner_id=account and seq>p_after
      union all select 'settings',seq,to_jsonb(t) from public.study_settings t where owner_id=account and seq>p_after
      union all select 'learning_events',seq,to_jsonb(t) from public.study_learning_events t
        where p_learning is true and owner_id=account and seq>p_after and (p_matching is true or not (data ? 'matchingChoices'))
    ) changes order by seq limit p_limit
  ) page;
  return output;
end $$;
revoke all on function public.study_sync_pull(bigint,integer,boolean,boolean) from public,anon,authenticated;
grant execute on function public.study_sync_pull(bigint,integer,boolean,boolean) to authenticated;

create or replace function public.study_sync_pull(p_after bigint, p_limit integer, p_learning boolean) returns jsonb
language sql security definer set search_path='' as $$
  select public.study_sync_pull(p_after, p_limit, p_learning, false)
$$;

create or replace function public.study_sync_pull(p_after bigint default 0, p_limit integer default 200) returns jsonb
language sql security definer set search_path='' as $$
  select public.study_sync_pull(p_after, p_limit, false, false)
$$;

notify pgrst, 'reload schema';
