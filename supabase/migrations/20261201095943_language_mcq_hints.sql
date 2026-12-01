-- Keep the existing payload and relationship checks for previously stored records.
alter function public.study_validate_payload(text,jsonb) rename to study_validate_vocabulary_payload;

create function public.study_validate_payload(kind text, value jsonb) returns void
language plpgsql set search_path='' as $$
declare hints jsonb; eliminated jsonb; n integer;
begin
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

-- Keep existing session bindings, answer mapping and MCQ policies intact.
create or replace function public.study_validate_relations() returns trigger
language plpgsql security definer set search_path='' as $$
declare item jsonb; session jsonb; option_ids text[]; selected text[]; correct text[]; right_count integer; wrong_count integer; perfect boolean; score numeric; filter_id text; hints jsonb;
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
      hints:=new.data->'vocabulary'->'hints';
      if hints is null then
        score:=case when perfect then 1 else 0 end;
      else
        score:=case when perfect and (new.data->'vocabulary'->>'firstAttempt')::boolean
          then ((hints->>'limit')::numeric-(hints->>'used')::numeric)/(hints->>'limit')::numeric else 0 end;
        perfect:=perfect and (new.data->'vocabulary'->>'firstAttempt')::boolean and (hints->>'used')::integer=0;
      end if;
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
