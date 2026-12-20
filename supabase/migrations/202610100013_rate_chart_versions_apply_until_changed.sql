-- Collection pricing uses the exact chart version saved with the collection.
-- A chart version remains valid for any entered collection date/time; publishing a new version only changes future quotes.
create or replace function public.sync_milk_collection(p_operation_id uuid, p_collection jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_dairy_id uuid := (p_collection ->> 'dairy_id')::uuid;
  v_id uuid := (p_collection ->> 'id')::uuid;
  v_idempotency_key uuid := (p_collection ->> 'idempotency_key')::uuid;
  v_customer_id uuid := (p_collection ->> 'customer_id')::uuid;
  v_device_id uuid := (p_collection ->> 'device_id')::uuid;
  v_chart_id uuid := (p_collection ->> 'rate_chart_id')::uuid;
  v_version_id uuid := (p_collection ->> 'rate_chart_version_id')::uuid;
  v_created_by uuid := (select auth.uid());
  v_collection_date date := (p_collection ->> 'collection_date')::date;
  v_collection_time time := (p_collection ->> 'collection_time')::time;
  v_shift text := p_collection ->> 'shift';
  v_milk_type text := p_collection ->> 'milk_type';
  v_receipt_number text := p_collection ->> 'receipt_number';
  v_quantity numeric := (p_collection ->> 'quantity_liters')::numeric;
  v_fat numeric := (p_collection ->> 'fat')::numeric;
  v_snf numeric := nullif(p_collection ->> 'snf', '')::numeric;
  v_clr numeric := nullif(p_collection ->> 'clr', '')::numeric;
  v_bonus numeric := coalesce(nullif(p_collection ->> 'bonus', '')::numeric, 0);
  v_reduction numeric := coalesce(nullif(p_collection ->> 'reduction', '')::numeric, 0);
  v_loan_recovery numeric := coalesce(nullif(p_collection ->> 'loan_recovery', '')::numeric, 0);
  v_other_adjustment numeric := coalesce(nullif(p_collection ->> 'other_adjustment', '')::numeric, 0);
  v_rate numeric;
  v_supplied_rate numeric := (p_collection ->> 'rate')::numeric;
  v_gross numeric;
  v_net numeric;
  v_payload_hash text := encode(extensions.digest(convert_to(p_collection::text, 'UTF8'), 'sha256'), 'hex');
  v_prior public.sync_receipts%rowtype;
  v_existing public.milk_collections%rowtype;
  v_basis text;
  v_chart_milk_type text;
  v_chart_version integer;
  v_loan_id uuid;
  v_loan_balance numeric;
  v_loan_configured_recovery numeric;
  v_loan_expected_recovery numeric;
  v_loan_recovery_overridden boolean := coalesce((p_collection ->> 'loan_recovery_overridden')::boolean, false);
  v_response jsonb;
begin
  if v_created_by is null or not private.has_dairy_access(v_dairy_id, array['OWNER', 'MANAGER', 'OPERATOR']) then
    raise exception using errcode = '42501', message = 'Dairy membership is required';
  end if;
  if p_operation_id is null or v_id is null or v_idempotency_key is null or v_receipt_number is null then
    raise exception using errcode = '22023', message = 'Required collection identifiers are missing';
  end if;
  if v_shift is null or v_shift not in ('MORNING', 'EVENING') or v_quantity is null or v_quantity <= 0
     or v_fat is null or v_fat < 0 or v_bonus < 0 or v_reduction < 0 or v_loan_recovery < 0 then
    raise exception using errcode = '22023', message = 'Collection values are outside the allowed range';
  end if;

  select * into v_prior from public.sync_receipts
  where dairy_id = v_dairy_id and operation_id = p_operation_id;
  if found then
    if v_prior.payload_hash <> v_payload_hash or v_prior.entity_id <> v_id then
      raise exception using errcode = '22000', message = 'Idempotency key was reused with a different collection';
    end if;
    return v_prior.response;
  end if;

  select * into v_existing from public.milk_collections
  where dairy_id = v_dairy_id and idempotency_key = v_idempotency_key;
  if found then
    if v_existing.id <> v_id then
      raise exception using errcode = '23505', message = 'Collection idempotency key belongs to another record';
    end if;
    v_response := jsonb_build_object('collection_id', v_existing.id, 'status', 'SYNCED');
    insert into public.sync_receipts (dairy_id, operation_id, payload_hash, entity_type, entity_id, response)
    values (v_dairy_id, p_operation_id, v_payload_hash, 'milk_collection', v_existing.id, v_response);
    return v_response;
  end if;

  if not exists (
    select 1 from public.customers as c
    where c.dairy_id = v_dairy_id and c.id = v_customer_id and c.active and c.archived_at is null
  ) then
    raise exception using errcode = '23503', message = 'Customer is not active in this dairy';
  end if;
  if not exists (
    select 1 from public.devices as d
    where d.dairy_id = v_dairy_id and d.id = v_device_id and d.revoked_at is null
  ) then
    raise exception using errcode = '42501', message = 'This device is not authorized to sync';
  end if;

  select rc.basis, rc.milk_type, rcv.version
  into v_basis, v_chart_milk_type, v_chart_version
  from public.rate_charts as rc
  join public.rate_chart_versions as rcv
    on rcv.dairy_id = rc.dairy_id and rcv.rate_chart_id = rc.id
  where rc.dairy_id = v_dairy_id and rc.id = v_chart_id and rcv.id = v_version_id;
  if not found or v_chart_milk_type <> v_milk_type then
    raise exception using errcode = '23503', message = 'Rate chart version does not match this collection';
  end if;

  if (p_collection ->> 'rate_chart_version')::integer <> v_chart_version then
    raise exception using errcode = '22023', message = 'Rate chart version number does not match';
  end if;

  select e.rate into v_rate
  from public.rate_chart_entries as e
  where e.dairy_id = v_dairy_id and e.rate_chart_version_id = v_version_id
    and case v_basis
      when 'FAT' then e.fat = v_fat and e.snf is null
      when 'SNF' then e.fat is null and e.snf = v_snf
      when 'FAT_SNF' then e.fat = v_fat and e.snf = v_snf
      else false
    end
  limit 1;
  if v_rate is null or v_rate <> v_supplied_rate then
    raise exception using errcode = '22023', message = 'Collection rate does not match the saved rate chart';
  end if;

  v_gross := round(v_quantity * v_rate, 2);
  v_net := round(v_gross + v_bonus + v_other_adjustment - v_reduction - v_loan_recovery, 2);
  if v_gross <> (p_collection ->> 'gross_amount')::numeric
     or v_net <> (p_collection ->> 'net_amount')::numeric then
    raise exception using errcode = '22023', message = 'Collection totals do not match the financial calculation';
  end if;

  if v_loan_recovery > 0 or v_loan_recovery_overridden then
    select l.id, l.reduction_per_collection into v_loan_id, v_loan_configured_recovery
    from public.loans as l
    where l.dairy_id = v_dairy_id and l.customer_id = v_customer_id and l.status = 'ACTIVE'
    order by l.created_at desc
    limit 1
    for update;
    if v_loan_id is null then
      raise exception using errcode = '22023', message = 'No active loan can be recovered from';
    end if;
    select l.principal_amount + coalesce(sum(lt.amount), 0) into v_loan_balance
    from public.loans as l
    left join public.loan_transactions as lt on lt.dairy_id = l.dairy_id and lt.loan_id = l.id
    where l.dairy_id = v_dairy_id and l.id = v_loan_id
    group by l.principal_amount;
    if v_loan_recovery > greatest(coalesce(v_loan_balance, 0), 0) then
      raise exception using errcode = '22023', message = 'Loan recovery exceeds the outstanding loan balance';
    end if;
    v_loan_expected_recovery := least(greatest(coalesce(v_loan_balance, 0), 0), v_loan_configured_recovery);
    if v_loan_recovery_overridden and not private.has_dairy_access(v_dairy_id, array['OWNER', 'MANAGER']) then
      raise exception using errcode = '42501', message = 'Loan recovery override requires manager authorization';
    end if;
    if v_loan_recovery <> v_loan_expected_recovery and not v_loan_recovery_overridden then
      raise exception using errcode = '22023', message = 'Loan recovery does not match the configured collection deduction';
    end if;
  end if;

  insert into public.milk_collections (
    id, dairy_id, customer_id, device_id, created_by, idempotency_key, receipt_number,
    collection_date, collection_time, shift, milk_type, quantity_liters, fat, snf, clr,
    rate_chart_id, rate_chart_version_id, rate_chart_version, rate, gross_amount, bonus,
    reduction, loan_recovery, other_adjustment, net_amount
  ) values (
    v_id, v_dairy_id, v_customer_id, v_device_id, v_created_by, v_idempotency_key, v_receipt_number,
    v_collection_date, v_collection_time, v_shift, v_milk_type, v_quantity, v_fat, v_snf, v_clr,
    v_chart_id, v_version_id, v_chart_version, v_rate, v_gross, v_bonus,
    v_reduction, v_loan_recovery, v_other_adjustment, v_net
  );

  if v_loan_recovery > 0 then
    insert into public.loan_transactions (
      id, dairy_id, loan_id, collection_id, idempotency_key, kind, amount, note, created_by
    ) values (
      gen_random_uuid(), v_dairy_id, v_loan_id, v_id, v_idempotency_key,
      'COLLECTION_RECOVERY', -v_loan_recovery,
      case when v_loan_recovery_overridden
        then 'Authorized recovery override. Configured recovery: ' || v_loan_expected_recovery::text || '; applied: ' || v_loan_recovery::text
        else 'Recovered from milk collection'
      end,
      v_created_by
    );
  end if;
  if v_loan_recovery_overridden then
    insert into public.audit_logs (dairy_id, actor_id, device_id, action, entity_type, entity_id, after_state)
    values (
      v_dairy_id, v_created_by, v_device_id, 'LOAN_RECOVERY_OVERRIDDEN', 'milk_collection', v_id,
      jsonb_build_object('configured_recovery', v_loan_expected_recovery, 'applied_recovery', v_loan_recovery)
    );
  end if;

  v_response := jsonb_build_object('collection_id', v_id, 'status', 'SYNCED');
  insert into public.sync_receipts (dairy_id, operation_id, payload_hash, entity_type, entity_id, response)
  values (v_dairy_id, p_operation_id, v_payload_hash, 'milk_collection', v_id, v_response);
  return v_response;
end;
$$;
revoke all on function public.sync_milk_collection(uuid, jsonb) from public, anon;
grant execute on function public.sync_milk_collection(uuid, jsonb) to authenticated;
