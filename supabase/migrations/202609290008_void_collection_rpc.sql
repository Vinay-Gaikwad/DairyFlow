revoke insert, update, delete on public.milk_collections from public, anon, authenticated;
grant select on public.milk_collections to authenticated;

create function public.void_milk_collection(
  p_dairy_id uuid,
  p_collection_id uuid,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_voided_at timestamptz;
  v_starts_on date;
  v_ends_on date;
  v_recovery record;
  v_reversal record;
  v_loan_balance numeric(14, 2);
  v_loan_version integer;
  v_reversals jsonb := '[]'::jsonb;
  v_status_updates jsonb := '[]'::jsonb;
begin
  if not private.has_dairy_access(p_dairy_id, array['OWNER', 'MANAGER']) then
    raise exception using errcode = '42501', message = 'Only a dairy owner or manager can void a collection';
  end if;
  if p_collection_id is null or p_reason is null or length(trim(p_reason)) not between 3 and 500 then
    raise exception using errcode = '22023', message = 'Enter a void reason between 3 and 500 characters';
  end if;

  perform 1 from public.milk_collections as mc
  where mc.dairy_id = p_dairy_id and mc.id = p_collection_id
  for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'The collection was not found in this dairy';
  end if;
  if exists (
    select 1 from public.settlement_bill_items as item
    join public.settlement_bills as bill on bill.dairy_id = item.dairy_id and bill.id = item.bill_id
    where item.dairy_id = p_dairy_id and item.collection_id = p_collection_id and bill.state = 'FINALIZED'
  ) then
    raise exception using errcode = '22023', message = 'A collection in a finalized settlement cannot be voided';
  end if;

  select period.starts_on, period.ends_on into v_starts_on, v_ends_on
  from public.settlement_bill_items as item
  join public.settlement_bills as bill on bill.dairy_id = item.dairy_id and bill.id = item.bill_id
  join public.billing_periods as period on period.dairy_id = bill.dairy_id and period.id = bill.period_id
  where item.dairy_id = p_dairy_id and item.collection_id = p_collection_id and bill.state = 'DRAFT'
  order by period.starts_on desc limit 1;

  update public.milk_collections as mc set
    voided_at = now(), voided_by = (select auth.uid()), void_reason = trim(p_reason), updated_at = now()
  where mc.dairy_id = p_dairy_id and mc.id = p_collection_id and mc.voided_at is null
  returning mc.voided_at into v_voided_at;
  if v_voided_at is null then
    raise exception using errcode = '22023', message = 'This collection has already been voided';
  end if;

  for v_recovery in
    select lt.id, lt.loan_id, lt.amount
    from public.loan_transactions as lt
    where lt.dairy_id = p_dairy_id and lt.collection_id = p_collection_id and lt.kind = 'COLLECTION_RECOVERY'
    order by lt.id for update
  loop
    insert into public.loan_transactions (
      id, dairy_id, loan_id, collection_id, idempotency_key, kind, amount, note, created_by
    ) values (
      gen_random_uuid(), p_dairy_id, v_recovery.loan_id, p_collection_id, gen_random_uuid(), 'REVERSAL',
      -v_recovery.amount, 'Collection voided: ' || trim(p_reason), (select auth.uid())
    ) returning id, dairy_id, loan_id, collection_id, idempotency_key, kind, amount, note, created_by, created_at
      into v_reversal;

    v_reversals := v_reversals || jsonb_build_array(jsonb_build_object(
      'id', v_reversal.id, 'dairy_id', v_reversal.dairy_id, 'loan_id', v_reversal.loan_id,
      'collection_id', v_reversal.collection_id, 'idempotency_key', v_reversal.idempotency_key,
      'kind', v_reversal.kind, 'amount', v_reversal.amount, 'note', v_reversal.note,
      'created_by', v_reversal.created_by, 'created_at', v_reversal.created_at
    ));

    select loan.principal_amount + coalesce(sum(lt.amount), 0) into v_loan_balance
    from public.loans as loan
    left join public.loan_transactions as lt on lt.dairy_id = loan.dairy_id and lt.loan_id = loan.id
    where loan.dairy_id = p_dairy_id and loan.id = v_recovery.loan_id
    group by loan.principal_amount;
    update public.loans as loan set status = 'ACTIVE', version = loan.version + 1
    where loan.dairy_id = p_dairy_id and loan.id = v_recovery.loan_id
      and loan.status = 'COMPLETED' and v_loan_balance > 0
    returning loan.version into v_loan_version;
    if v_loan_version is not null then
      v_status_updates := v_status_updates || jsonb_build_array(jsonb_build_object(
        'id', v_recovery.loan_id, 'status', 'ACTIVE', 'version', v_loan_version
      ));
      v_loan_version := null;
    end if;
  end loop;

  if v_starts_on is not null and v_ends_on is not null then
    perform public.generate_settlement_bills(p_dairy_id, v_starts_on, v_ends_on);
  end if;

  return jsonb_build_object(
    'collection_id', p_collection_id, 'status', 'VOIDED', 'voided_at', v_voided_at,
    'loan_reversals', v_reversals, 'loan_status_updates', v_status_updates
  );
end;
$$;
revoke all on function public.void_milk_collection(uuid, uuid, text) from public, anon;
grant execute on function public.void_milk_collection(uuid, uuid, text) to authenticated;
