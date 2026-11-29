-- Optional category fields preserve the existing record envelopes and IDs.
alter function public.study_validate_payload(text,jsonb) rename to study_validate_base_payload;

create function public.study_validate_payload(kind text, value jsonb) returns void
language plpgsql set search_path='' as $$
declare config jsonb; field text;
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
        or coalesce(config->>'type','') not in ('translation-cards','typed-translation')
        or coalesce(config->>'direction','') not in ('target-first','reference-first')
        or value->'filter'->>'category' is distinct from 'languages' or value->>'mode'<>'cards'
        or value->'selected'<>'[]'::jsonb or value->'optionOrder'<>'[]'::jsonb
        or (config->>'type'='typed-translation' and (value->>'revealed')::boolean)
        then raise exception 'Invalid translation exercise state' using errcode='22023'; end if;
    end if;
  elsif kind='attempts' and value ? 'typedAnswer' then
    if jsonb_typeof(value->'typedAnswer') is distinct from 'string' or length(value->>'typedAnswer')>100000 then
      raise exception 'Invalid typed answer' using errcode='22023';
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
    if session->'exercise'->>'type'='typed-translation' then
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
-- A legacy client editing a synced name must never erase the group category.
create function public.study_keep_group_category() returns trigger
language plpgsql set search_path='' as $$
begin
  if (old.data ? 'language') <> (new.data ? 'language') then
    raise exception 'A language or subject cannot change category' using errcode='22023';
  end if;
  return new;
end $$;

create trigger study_keep_group_category before update on public.study_subjects
for each row execute function public.study_keep_group_category();
revoke all on function public.study_keep_group_category() from public,anon,authenticated;
