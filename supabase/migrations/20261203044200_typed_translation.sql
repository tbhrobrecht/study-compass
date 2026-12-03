-- Keep this offline grading contract aligned with src/domain/typed-translation.ts.
-- Older attempts have no typedRound and retain their original exact-match score.
create function public.study_translation_key(value text) returns text
language sql immutable strict set search_path='' as $$
  select translate(
    rtrim(regexp_replace(translate(btrim(regexp_replace(normalize(value, NFC) collate "C",
      E'[\t\n\v\f\r \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+', ' ', 'g')),
      '’‘', chr(39)||chr(39)), '[.!?。！？]+$', '')),
    'ABCDEFGHIJKLMNOPQRSTUVWXYZÀÂÄÇÉÈÊËÎÏÔÖÙÛÜŸÁÍÓÚÑÃÕÅÆØŒ',
    'abcdefghijklmnopqrstuvwxyzàâäçéèêëîïôöùûüÿáíóúñãõåæøœ')
$$;

create function public.study_translation_close(answer text, expected text) returns boolean
language plpgsql immutable strict set search_path='' as $$
declare
  a text := regexp_replace(normalize(answer, NFD) collate "C", E'[\u0300-\u036f]', '', 'g');
  b text := regexp_replace(normalize(expected, NFD) collate "C", E'[\u0300-\u036f]', '', 'g');
  n integer := greatest(length(a), length(b));
  swap text;
begin
  if a collate "C" !~ '^[a-z]+$' or b collate "C" !~ '^[a-z]+$' then return false; end if;
  if a collate "C" = b collate "C" then return true; end if;
  if n not between 5 and 64 or abs(length(a)-length(b)) > 1 or left(a,1) <> left(b,1) then return false; end if;
  if length(a)=length(b) then
    return exists(select 1 from generate_series(2,n-1) i where
      (left(a,i-1)||substr(a,i+1,1)||substr(a,i,1)||substr(a,i+2)) collate "C" = b collate "C");
  end if;
  if length(a)<length(b) then swap:=a; a:=b; b:=swap; end if;
  return exists(select 1 from generate_series(2,n) i where
    (left(a,i-1)||substr(a,i+1)) collate "C" = b collate "C");
end $$;

create function public.study_translation_score(answer text, item jsonb, direction text) returns numeric
language plpgsql immutable strict set search_path='' as $$
declare
  key text := public.study_translation_key(answer);
  candidate text;
  score numeric := 0;
  reversed boolean := direction='reference-first';
begin
  if key='' then return 0; end if;
  for candidate in
    select public.study_translation_key(case when reversed then item->>'term' else item->>'definition' end)
    union all
    select public.study_translation_key(alt)
      from jsonb_each_text(item->'metadata') entry,
        lateral regexp_split_to_table(entry.value, E'[\r\n|]+') alt
      where lower(regexp_replace(btrim(entry.key, E' \t'), '[[:blank:]_-]+', ' ', 'g') collate "C") =
        case when reversed then 'alternative terms' else 'alternative translations' end
  loop
    if key collate "C" = candidate collate "C" then return 1; end if;
    if score=0 and public.study_translation_close(key,candidate) then score:=0.5; end if;
  end loop;
  return score;
end $$;

revoke all on function public.study_translation_key(text) from public, anon, authenticated;
revoke all on function public.study_translation_close(text,text) from public, anon, authenticated;
revoke all on function public.study_translation_score(text,jsonb,text) from public, anon, authenticated;

create or replace function public.study_validate_practice_state() returns trigger
language plpgsql set search_path = '' as $$
declare hints jsonb := new.data->'choiceHints'; correct jsonb;
begin
  if new.data ? 'practiceOrder' and (
    coalesce(new.data->>'practiceOrder','') not in ('adaptive','unrestricted')
    or (new.data->>'mode' <> 'quick' and coalesce(new.data->'exercise'->>'type','') not in ('vocabulary-practice','typed-translation'))
  ) then raise exception 'Invalid practice ordering' using errcode='22023'; end if;
  if new.data ? 'typedHints' and (new.data->'typedHints' not in ('1'::jsonb,'2'::jsonb)
    or new.data->'exercise'->>'type' is distinct from 'typed-translation' or new.data->>'status'<>'active')
    then raise exception 'Invalid translation hints' using errcode='22023'; end if;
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
    if new.data ? 'typedRound' and session->'exercise'->>'type' is distinct from 'typed-translation' then
      raise exception 'Unexpected typed answer' using errcode='22023';
    elsif session->'exercise'->>'type'='vocabulary-practice' then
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
        or jsonb_typeof(new.data->'typedAnswer') is distinct from 'string'
        then raise exception 'Invalid typed translation attempt' using errcode='22023'; end if;
      if new.data ? 'typedRound' then
        if jsonb_typeof(new.data->'typedRound') is distinct from 'number'
          or new.data->>'typedRound' !~ '^[0-9]{1,5}$'
          or not (session->'queue' ? new.item_id)
          or (new.data->>'typedAnswer'<>'' and public.study_clean_text(new.data->>'typedAnswer')='')
          then raise exception 'Invalid typed translation round' using errcode='22023'; end if;
        score := public.study_translation_score(new.data->>'typedAnswer', item, session->'exercise'->>'direction');
        perfect := score=1;
      else
        if public.study_clean_text(new.data->>'typedAnswer')='' then
          raise exception 'Invalid typed translation attempt' using errcode='22023';
        end if;
        perfect := public.study_clean_text(new.data->>'typedAnswer') collate "C" =
          public.study_clean_text(case session->'exercise'->>'direction' when 'reference-first' then item->>'term' else item->>'definition' end) collate "C";
        score := case when perfect then 1 else 0 end;
      end if;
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
