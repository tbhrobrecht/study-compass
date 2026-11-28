-- Production hardening: reject null limits/batches and compare full canonical identities.
create or replace function public.study_sync_pull(p_after bigint default 0, p_limit integer default 200) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare account uuid := auth.uid(); output jsonb;
begin
  if account is null then raise exception 'Authentication required' using errcode='28000'; end if;
  if p_after is null or p_limit is null or p_after < 0 or p_limit not between 1 and 500 then raise exception 'Invalid cursor or page size' using errcode='22023'; end if;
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
    if kind not in ('subjects','lectures','decks','items','sessions','attempts','bookmarks','settings') or length(record_id) not between 1 and 200 or expected < 0 or (deleted and kind<>'bookmarks') then raise exception 'Invalid operation' using errcode='22023'; end if;
    if not deleted then
      if value->>'id' is distinct from record_id then raise exception 'Record ID mismatch' using errcode='22023'; end if;
      perform public.study_validate_payload(kind,value);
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
    elsif current_row is not null and ((current_row->>'version')::bigint<>expected or kind in ('items','attempts')) then outcome := 'conflict';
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

grant execute on function public.study_sync_pull(bigint,integer), public.study_sync_push(jsonb) to authenticated;
