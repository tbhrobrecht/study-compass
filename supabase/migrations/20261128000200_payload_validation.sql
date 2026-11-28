-- Strict server-side shape and relational validation mirrors the portable model.
create or replace function public.study_clean_text(value text) returns text
language sql immutable strict set search_path = '' as $$
  select normalize(pg_catalog.btrim(pg_catalog.replace(pg_catalog.replace(value, E'\r\n', E'\n'), E'\r', E'\n'),
    E' \t\n\v\f\r\u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff'), NFC)
$$;

create or replace function public.study_validate_payload(kind text, value jsonb) returns void
language plpgsql set search_path = '' as $$
declare spec jsonb; field text; expected text; option_ids text[]; answers text[]; n integer; entry jsonb;
begin
  if jsonb_typeof(value) is distinct from 'object' then raise exception 'Record must be an object' using errcode='22023'; end if;
  spec := case kind
    when 'subjects' then '{"id":"string","name":"string"}'::jsonb
    when 'lectures' then '{"id":"string","subjectId":"string","name":"string"}'::jsonb
    when 'decks' then '{"id":"string","subjectId":"string","name":"string","createdAt":"string"}'::jsonb
    when 'items' then '{"id":"string","deckId":"string","createdAt":"string","kind":"string","metadata":"object"}'::jsonb
    when 'sessions' then '{"id":"string","mode":"string","status":"string","queue":"array","index":"number","selected":"array","optionOrder":"array","revealed":"boolean","answered":"boolean","policy":"string","filter":"object","startedAt":"string","questionStartedAt":"string","updatedAt":"string","revision":"number"}'::jsonb
    when 'attempts' then '{"id":"string","itemId":"string","sessionId":"string","at":"string","responseMs":"number","selected":"array","score":"number","perfect":"boolean","policy":"string"}'::jsonb
    when 'bookmarks' then '{"id":"string","at":"string"}'::jsonb
    when 'settings' then '{"id":"string","theme":"string"}'::jsonb
    else null end;
  if spec is null then raise exception 'Unknown entity' using errcode='22023'; end if;
  if kind='items' then
    spec := spec || case value->>'kind' when 'card' then '{"term":"string","definition":"string","formula":"string"}'::jsonb when 'mcq' then '{"question":"string","options":"array","correct":"array","explanation":"string"}'::jsonb else null end;
    if spec is null then raise exception 'Unknown item kind' using errcode='22023'; end if;
  end if;
  for field, expected in select key, v #>> '{}' from jsonb_each(spec) e(key,v) loop
    if jsonb_typeof(value->field) is distinct from expected then raise exception 'Invalid or missing field: %',field using errcode='22023'; end if;
    if expected='string' and length(value->>field)>100000 then raise exception 'Text limit exceeded' using errcode='22023'; end if;
  end loop;
  foreach field in array array['id','subjectId','deckId','itemId','sessionId'] loop
    if value ? field and length(value->>field) not between 1 and 200 then raise exception 'Invalid identifier' using errcode='22023'; end if;
  end loop;
  if value ? 'name' and length(public.study_clean_text(value->>'name'))=0 then raise exception 'Name is required' using errcode='22023'; end if;
  foreach field in array array['createdAt','at','startedAt','updatedAt','questionStartedAt','deadline'] loop
    if value ? field and value->field <> 'null'::jsonb then
      if jsonb_typeof(value->field)<>'string' or value->>field !~ '^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?(Z|[+-]\d\d:\d\d)$' then raise exception 'Invalid timestamp' using errcode='22023'; end if;
      perform (value->>field)::timestamptz;
    end if;
  end loop;
  if kind='decks' and (not value ? 'lectureId' or jsonb_typeof(value->'lectureId') not in ('string','null') or (value->'lectureId'<>'null'::jsonb and length(value->>'lectureId') not between 1 and 200)) then raise exception 'Invalid lecture ID' using errcode='22023'; end if;
  if kind='items' then
    if exists(select 1 from jsonb_each(value->'metadata') e where jsonb_typeof(e.value)<>'string') then raise exception 'Invalid legacy metadata' using errcode='22023'; end if;
    if value->>'kind'='card' then
      if length(public.study_clean_text(value->>'term'))=0 or length(public.study_clean_text(value->>'definition'))=0 then raise exception 'Empty card' using errcode='22023'; end if;
    else
      if length(public.study_clean_text(value->>'question'))=0 then raise exception 'Empty question' using errcode='22023'; end if;
      select array_agg(o->>'id') into option_ids from jsonb_array_elements(value->'options') o;
      select array_agg(a) into answers from jsonb_array_elements_text(value->'correct') a;
      if coalesce(cardinality(option_ids),0) not between 2 and 4 or not array['a','b'] <@ option_ids or not option_ids <@ array['a','b','c','d'] or array_position(option_ids,null) is not null or cardinality(option_ids)<>(select count(distinct x) from unnest(option_ids)x)
        or coalesce(cardinality(answers),0) not between 1 and 4 or not answers <@ option_ids or array_position(answers,null) is not null or cardinality(answers)<>(select count(distinct x) from unnest(answers)x)
        or exists(select 1 from jsonb_array_elements(value->'options')o where jsonb_typeof(o->'id') is distinct from 'string' or jsonb_typeof(o->'text') is distinct from 'string' or coalesce(length(public.study_clean_text(o->>'text')),0) not between 1 and 100000)
        then raise exception 'Invalid question options or answers' using errcode='22023'; end if;
    end if;
  end if;
  if kind in ('sessions','attempts') then
    if value->>'policy' not in ('all-or-nothing','positive','penalised','legacy') then raise exception 'Invalid policy' using errcode='22023'; end if;
    foreach field in array case when kind='sessions' then array['selected','optionOrder'] else array['selected'] end loop
      select array_agg(a) into answers from jsonb_array_elements_text(value->field)a;
      if coalesce(cardinality(answers),0)>4 or not coalesce(answers,'{}'::text[]) <@ array['a','b','c','d'] or array_position(answers,null) is not null or coalesce(cardinality(answers),0)<>(select count(distinct x) from unnest(answers)x) then raise exception 'Invalid answer identifiers' using errcode='22023'; end if;
    end loop;
  end if;
  if kind='sessions' then
    n:=jsonb_array_length(value->'queue');
    if value->>'mode' not in ('quick','cards','exam') or value->>'status' not in ('active','complete') or n not between 1 and 100000
      or (value->>'index')::numeric<>trunc((value->>'index')::numeric) or (value->>'index')::numeric not between 0 and n or (value->>'status'='active' and (value->>'index')::integer>=n)
      or (value->>'revision')::numeric<>trunc((value->>'revision')::numeric) or (value->>'revision')::numeric not between 0 and 9007199254740991
      or not value ? 'deadline' or jsonb_typeof(value->'deadline') not in ('string','null') then raise exception 'Invalid session state' using errcode='22023'; end if;
    if exists(select 1 from jsonb_array_elements(value->'queue')q where jsonb_typeof(q)<>'string' or length(q #>> '{}') not between 1 and 200) then raise exception 'Invalid session queue' using errcode='22023'; end if;
    foreach field in array array['subjectId','lectureId','deckId','target'] loop
      if jsonb_typeof(value->'filter'->field) is distinct from 'string' then raise exception 'Invalid filter' using errcode='22023'; end if;
    end loop;
    if value->'filter'->>'target' not in ('all','incorrect','bookmarked') then raise exception 'Invalid filter target' using errcode='22023'; end if;
    if value->'deadline'<>'null'::jsonb and (value->>'mode'<>'exam' or (value->>'deadline')::timestamptz<=(value->>'startedAt')::timestamptz) then raise exception 'Invalid exam deadline' using errcode='22023'; end if;
  elsif kind='attempts' then
    if (value->>'score')::numeric not between 0 and 1 or (value->>'responseMs')::numeric<0 or not value ? 'recall' or jsonb_typeof(value->'recall') not in ('string','null') or (value->'recall'<>'null'::jsonb and value->>'recall' not in ('again','hard','good','easy')) then raise exception 'Invalid attempt' using errcode='22023'; end if;
  elsif kind='settings' and (value->>'id'<>'preferences' or value->>'theme' not in ('system','light','dark')) then raise exception 'Invalid preferences' using errcode='22023'; end if;
end $$;

create function public.study_validate_relations() returns trigger
language plpgsql security definer set search_path='' as $$
declare item jsonb; session jsonb; option_ids text[]; selected text[]; correct text[]; right_count integer; wrong_count integer; perfect boolean; score numeric; filter_id text;
begin
  if tg_table_name='study_sessions' then
    if exists(select 1 from jsonb_array_elements_text(new.data->'queue')q left join public.study_items i on i.owner_id=new.owner_id and i.id=q where i.id is null or (i.data->>'kind'='card')<>(new.data->>'mode'='cards')) then raise exception 'Session has missing or incompatible items' using errcode='23503'; end if;
    select data into item from public.study_items where owner_id=new.owner_id and id=new.data->'queue'->>((new.data->>'index')::integer);
    if item->>'kind'='mcq' then
      select array_agg(o->>'id' order by o->>'id') into option_ids from jsonb_array_elements(item->'options')o;
      if option_ids is distinct from (select array_agg(a order by a) from jsonb_array_elements_text(new.data->'optionOrder')a) or exists(select 1 from jsonb_array_elements_text(new.data->'selected')a where not a=any(option_ids)) then raise exception 'Invalid session answer mapping' using errcode='22023'; end if;
    end if;
    filter_id:=new.data->'filter'->>'subjectId'; if filter_id<>'' and not exists(select 1 from public.study_subjects where owner_id=new.owner_id and id=filter_id) then raise exception 'Missing filter subject' using errcode='23503'; end if;
    filter_id:=new.data->'filter'->>'lectureId'; if filter_id<>'' and not exists(select 1 from public.study_lectures where owner_id=new.owner_id and id=filter_id) then raise exception 'Missing filter lecture' using errcode='23503'; end if;
    filter_id:=new.data->'filter'->>'deckId'; if filter_id<>'' and not exists(select 1 from public.study_decks where owner_id=new.owner_id and id=filter_id) then raise exception 'Missing filter deck' using errcode='23503'; end if;
  else
    select data into item from public.study_items where owner_id=new.owner_id and id=new.item_id;
    select data into session from public.study_sessions where owner_id=new.owner_id and id=new.session_id;
    if item is null or session is null or session->>'policy'<>new.data->>'policy' then raise exception 'Missing attempt references or mismatched policy' using errcode='23503'; end if;
    select coalesce(array_agg(a),'{}'::text[]) into selected from jsonb_array_elements_text(new.data->'selected')a;
    if item->>'kind'='mcq' then
      select array_agg(o->>'id') into option_ids from jsonb_array_elements(item->'options')o;
      select array_agg(a) into correct from jsonb_array_elements_text(item->'correct')a;
      if not selected <@ option_ids or new.data->'recall'<>'null'::jsonb then raise exception 'Invalid attempt answers' using errcode='22023'; end if;
      select count(*) filter(where a=any(correct)),count(*) filter(where not a=any(correct)) into right_count,wrong_count from unnest(selected)a;
      perfect:=wrong_count=0 and right_count=cardinality(correct);
      score:=case new.data->>'policy' when 'all-or-nothing' then case when perfect then 1 else 0 end when 'positive' then right_count::numeric/cardinality(correct) when 'penalised' then greatest(0,(right_count-wrong_count)::numeric/cardinality(correct)) when 'legacy' then case when cardinality(correct)=1 then case when perfect then 1 else 0 end else greatest(0,right_count::numeric/cardinality(correct)-0.25*wrong_count) end end;
    else
      if cardinality(selected)<>0 or new.data->'recall'='null'::jsonb then raise exception 'Invalid recall attempt' using errcode='22023'; end if;
      perfect:=new.data->>'recall'<>'again';score:=case when perfect then 1 else 0 end;
    end if;
    if abs((new.data->>'score')::numeric-score)>0.000000001 or (new.data->>'perfect')::boolean<>perfect then raise exception 'Attempt score does not match answers' using errcode='22023'; end if;
  end if;
  return new;
end $$;
create constraint trigger study_session_integrity after insert or update on public.study_sessions deferrable initially deferred for each row execute function public.study_validate_relations();
create constraint trigger study_attempt_integrity after insert or update on public.study_attempts deferrable initially deferred for each row execute function public.study_validate_relations();
revoke all on function public.study_validate_relations() from public,anon,authenticated;
revoke all on function public.study_validate_payload(text,jsonb) from public,anon,authenticated;
