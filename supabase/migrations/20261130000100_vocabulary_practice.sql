-- Extend validation for optional vocabulary records without rewriting existing data.
create or replace function public.study_validate_payload(kind text, value jsonb) returns void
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
        or jsonb_array_length(value->'queue')<>(select count(distinct q) from jsonb_array_elements_text(value->'queue') q)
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
revoke all on function public.study_validate_payload(text,jsonb) from public,anon,authenticated;

-- Keep existing session bindings, answer mapping and MCQ policies intact.
create or replace function public.study_validate_relations() returns trigger
language plpgsql security definer set search_path='' as $$
declare item jsonb; session jsonb; option_ids text[]; selected text[]; correct text[]; right_count integer; wrong_count integer; perfect boolean; score numeric; filter_id text;
begin
  if tg_table_name='study_sessions' then
    if exists(select 1 from jsonb_array_elements_text(new.data->'queue')q left join public.study_items i on i.owner_id=new.owner_id and i.id=q where i.id is null or (i.data->>'kind'='card')<>(new.data->>'mode'='cards')) then raise exception 'Session has missing or incompatible items' using errcode='23503'; end if;
    select data into item from public.study_items where owner_id=new.owner_id and id=new.data->'queue'->>((new.data->>'index')::integer);
    if tg_op='UPDATE' then
      if new.data->'exercise' is distinct from old.data->'exercise' then
        raise exception 'A session cannot change exercise or direction' using errcode='22023';
      end if;
    end if;
    if exists(select 1 from jsonb_array_elements_text(new.data->'vocabularyOptions') o
      left join public.study_items i on i.owner_id=new.owner_id and i.id=o
      where i.data->>'kind' is distinct from 'card') then
      raise exception 'Missing vocabulary option' using errcode='23503';
    end if;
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
    if session->'exercise'->>'type'='vocabulary-practice' then
      if not (new.data ? 'vocabulary') or item->>'kind'<>'card' or not exists(select 1 from public.study_items
        where owner_id=new.owner_id and id=new.data->'vocabulary'->>'optionId' and data->>'kind'='card')
        then raise exception 'Invalid vocabulary attempt references' using errcode='22023'; end if;
      perfect:=new.data->'vocabulary'->>'optionId'=new.item_id;
      if (selected[1]='a')<>perfect then raise exception 'Invalid vocabulary attempt answer' using errcode='22023'; end if;
      score:=case when perfect then 1 else 0 end;
    elsif new.data ? 'vocabulary' or session->'exercise'->>'type'='flashcard-review' then
      raise exception 'Unexpected vocabulary attempt' using errcode='22023';
    elsif session->'exercise'->>'type'='typed-translation' then
      if item->>'kind'<>'card' or cardinality(selected)<>0 or new.data->'recall'<>'null'::jsonb
        or coalesce(public.study_clean_text(new.data->>'typedAnswer'),'')=''
        then raise exception 'Invalid typed translation attempt' using errcode='22023'; end if;
      perfect := public.study_clean_text(new.data->>'typedAnswer') collate "C" =
        public.study_clean_text(case session->'exercise'->>'direction' when 'reference-first' then item->>'term' else item->>'definition' end) collate "C";
      score := case when perfect then 1 else 0 end;
    elsif new.data ? 'typedAnswer' then
      raise exception 'Unexpected typed answer' using errcode='22023';
    elsif item->>'kind'='mcq' then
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
