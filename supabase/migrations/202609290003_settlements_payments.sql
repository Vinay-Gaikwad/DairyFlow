create function public.generate_settlement_bills(p_dairy_id uuid, p_starts_on date, p_ends_on date)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_period_id uuid;
  v_period_day integer;
  v_expected_end date;
  v_customer record;
  v_bill_id uuid;
  v_previous_balance numeric(14, 2);
  v_generated integer := 0;
begin
  if not private.has_dairy_access(p_dairy_id, array['OWNER', 'MANAGER']) then
    raise exception using errcode = '42501', message = 'Only a dairy owner or manager can generate bills';
  end if;
  if p_starts_on is null or p_ends_on is null then
    raise exception using errcode = '22023', message = 'Choose a valid 10-day period';
  end if;
  v_period_day := extract(day from p_starts_on);
  if v_period_day = 1 then
    v_expected_end := p_starts_on + 9;
  elsif v_period_day = 11 then
    v_expected_end := p_starts_on + 9;
  elsif v_period_day = 21 then
    v_expected_end := (date_trunc('month', p_starts_on::timestamp) + interval '1 month - 1 day')::date;
  else
    raise exception using errcode = '22023', message = 'A 10-day period must start on the 1st, 11th, or 21st';
  end if;
  if p_ends_on <> v_expected_end then
    raise exception using errcode = '22023', message = 'The period end date does not match the selected 10-day cycle';
  end if;

  insert into public.billing_periods (dairy_id, starts_on, ends_on, created_by)
  values (p_dairy_id, p_starts_on, p_ends_on, (select auth.uid()))
  on conflict (dairy_id, starts_on, ends_on) do nothing;
  select bp.id into v_period_id from public.billing_periods as bp
  where bp.dairy_id = p_dairy_id and bp.starts_on = p_starts_on and bp.ends_on = p_ends_on
  for update;

  update public.settlement_bills as sb set state = 'VOIDED', version = version + 1
  where sb.dairy_id = p_dairy_id and sb.period_id = v_period_id and sb.state = 'DRAFT'
    and not exists (
      select 1 from public.milk_collections as mc
      where mc.dairy_id = sb.dairy_id and mc.customer_id = sb.customer_id
        and mc.collection_date between p_starts_on and p_ends_on and mc.voided_at is null
    );

  for v_customer in
    select mc.customer_id,
      sum(mc.quantity_liters) as total_liters,
      sum(mc.gross_amount) as gross_amount,
      sum(mc.bonus) as bonus,
      sum(mc.reduction) as reductions,
      sum(mc.loan_recovery) as loan_recovery,
      sum(mc.other_adjustment) as other_adjustment,
      sum(mc.net_amount) as net_payable
    from public.milk_collections as mc
    where mc.dairy_id = p_dairy_id and mc.collection_date between p_starts_on and p_ends_on
      and mc.voided_at is null
    group by mc.customer_id
  loop
    select greatest(
      coalesce(sb.net_payable + sb.previous_balance - coalesce(sum(p.amount), 0), 0),
      0
    ) into v_previous_balance
    from public.settlement_bills as sb
    join public.billing_periods as bp on bp.dairy_id = sb.dairy_id and bp.id = sb.period_id
    left join public.payments as p on p.dairy_id = sb.dairy_id and p.bill_id = sb.id
    where sb.dairy_id = p_dairy_id and sb.customer_id = v_customer.customer_id
      and sb.state = 'FINALIZED' and bp.starts_on < p_starts_on
    group by sb.id, sb.net_payable, sb.previous_balance, bp.starts_on
    order by bp.starts_on desc
    limit 1;
    v_previous_balance := coalesce(v_previous_balance, 0);

    insert into public.settlement_bills (
      dairy_id, period_id, customer_id, bill_number, state, total_liters,
      gross_amount, bonus, reductions, loan_recovery, other_adjustment,
      net_payable, previous_balance, version, created_by
    ) values (
      p_dairy_id, v_period_id, v_customer.customer_id,
      'DF-' || to_char(p_starts_on, 'YYYYMMDD') || '-' || left(replace(v_customer.customer_id::text, '-', ''), 12),
      'DRAFT', v_customer.total_liters, v_customer.gross_amount, v_customer.bonus,
      v_customer.reductions, v_customer.loan_recovery, v_customer.other_adjustment,
      v_customer.net_payable, v_previous_balance, 1, (select auth.uid())
    )
    on conflict (dairy_id, period_id, customer_id) do update set
      state = 'DRAFT', total_liters = excluded.total_liters,
      gross_amount = excluded.gross_amount, bonus = excluded.bonus,
      reductions = excluded.reductions, loan_recovery = excluded.loan_recovery,
      other_adjustment = excluded.other_adjustment, net_payable = excluded.net_payable,
      previous_balance = excluded.previous_balance, version = settlement_bills.version + 1,
      generated_at = now()
    where settlement_bills.state in ('DRAFT', 'VOIDED')
    returning id into v_bill_id;

    if v_bill_id is null then
      continue;
    end if;
    delete from public.settlement_bill_items
    where dairy_id = p_dairy_id and bill_id = v_bill_id;
    insert into public.settlement_bill_items (dairy_id, bill_id, collection_id, snapshot)
    select p_dairy_id, v_bill_id, mc.id, to_jsonb(mc)
    from public.milk_collections as mc
    where mc.dairy_id = p_dairy_id and mc.customer_id = v_customer.customer_id
      and mc.collection_date between p_starts_on and p_ends_on and mc.voided_at is null
    order by mc.collection_date, mc.collection_time, mc.receipt_number;
    v_generated := v_generated + 1;
  end loop;

  insert into public.audit_logs (dairy_id, actor_id, action, entity_type, entity_id, after_state)
  values (p_dairy_id, (select auth.uid()), 'SETTLEMENT_BILLS_GENERATED', 'billing_period', v_period_id,
    jsonb_build_object('starts_on', p_starts_on, 'ends_on', p_ends_on, 'bill_count', v_generated));
  return v_generated;
end;
$$;

create function public.finalize_settlement_bill(p_dairy_id uuid, p_bill_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_bill public.settlement_bills%rowtype;
begin
  if not private.has_dairy_access(p_dairy_id, array['OWNER', 'MANAGER']) then
    raise exception using errcode = '42501', message = 'Only a dairy owner or manager can finalize bills';
  end if;
  select * into v_bill from public.settlement_bills as sb
  where sb.dairy_id = p_dairy_id and sb.id = p_bill_id
  for update;
  if not found or v_bill.state <> 'DRAFT' then
    raise exception using errcode = '22023', message = 'Only a draft bill can be finalized';
  end if;
  if not exists (
    select 1 from public.settlement_bill_items as sbi
    where sbi.dairy_id = p_dairy_id and sbi.bill_id = p_bill_id
  ) then
    raise exception using errcode = '22023', message = 'A bill must contain collection rows before finalization';
  end if;
  update public.settlement_bills set state = 'FINALIZED', version = version + 1
  where dairy_id = p_dairy_id and id = p_bill_id;
  insert into public.audit_logs (dairy_id, actor_id, action, entity_type, entity_id, after_state)
  values (p_dairy_id, (select auth.uid()), 'SETTLEMENT_BILL_FINALIZED', 'settlement_bill', p_bill_id,
    jsonb_build_object('bill_number', v_bill.bill_number, 'net_payable', v_bill.net_payable, 'previous_balance', v_bill.previous_balance));
  return jsonb_build_object('bill_id', p_bill_id, 'state', 'FINALIZED', 'version', v_bill.version + 1);
end;
$$;

create function public.record_settlement_payment(
  p_payment_id uuid,
  p_dairy_id uuid,
  p_bill_id uuid,
  p_customer_id uuid,
  p_idempotency_key uuid,
  p_amount numeric,
  p_mode text,
  p_reference text,
  p_paid_at timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_bill public.settlement_bills%rowtype;
  v_prior public.payments%rowtype;
  v_paid numeric(14, 2);
  v_balance numeric(14, 2);
begin
  if not private.has_dairy_access(p_dairy_id, array['OWNER', 'MANAGER']) then
    raise exception using errcode = '42501', message = 'Only a dairy owner or manager can record payments';
  end if;
  if p_payment_id is null or p_idempotency_key is null or p_amount is null or p_amount <= 0
     or p_mode is null or p_mode not in ('CASH', 'UPI', 'BANK_TRANSFER', 'CHEQUE', 'OTHER')
     or p_reference is not null and length(p_reference) > 120 then
    raise exception using errcode = '22023', message = 'Payment details are incomplete or invalid';
  end if;
  select * into v_prior from public.payments as p
  where p.dairy_id = p_dairy_id and p.idempotency_key = p_idempotency_key;
  if found then
    if v_prior.id <> p_payment_id or v_prior.bill_id <> p_bill_id
       or v_prior.customer_id <> p_customer_id or v_prior.amount <> p_amount
       or v_prior.mode <> p_mode or v_prior.reference is distinct from nullif(trim(p_reference), '') then
      raise exception using errcode = '22000', message = 'Payment idempotency key was reused with different details';
    end if;
    return jsonb_build_object('payment_id', v_prior.id, 'status', 'RECORDED');
  end if;
  select * into v_bill from public.settlement_bills as sb
  where sb.dairy_id = p_dairy_id and sb.id = p_bill_id and sb.customer_id = p_customer_id
  for update;
  if not found or v_bill.state <> 'FINALIZED' then
    raise exception using errcode = '23503', message = 'Payment must refer to a finalized bill for this customer';
  end if;
  if exists (
    select 1 from public.settlement_bills as newer
    join public.billing_periods as newer_period on newer_period.dairy_id = newer.dairy_id and newer_period.id = newer.period_id
    join public.billing_periods as this_period on this_period.dairy_id = v_bill.dairy_id and this_period.id = v_bill.period_id
    where newer.dairy_id = p_dairy_id and newer.customer_id = p_customer_id
      and newer.state = 'FINALIZED' and newer_period.starts_on > this_period.starts_on
  ) then
    raise exception using errcode = '22023', message = 'Record payment against the latest finalized bill for this customer';
  end if;
  select coalesce(sum(p.amount), 0) into v_paid
  from public.payments as p where p.dairy_id = p_dairy_id and p.bill_id = p_bill_id;
  v_balance := v_bill.net_payable + v_bill.previous_balance - v_paid;
  if p_amount > v_balance then
    raise exception using errcode = '22023', message = 'Payment exceeds the outstanding customer balance';
  end if;
  insert into public.payments (
    id, dairy_id, bill_id, customer_id, idempotency_key, amount, mode, reference, paid_at, created_by
  ) values (
    p_payment_id, p_dairy_id, p_bill_id, p_customer_id, p_idempotency_key,
    p_amount, p_mode, nullif(trim(p_reference), ''), coalesce(p_paid_at, now()), (select auth.uid())
  );
  insert into public.audit_logs (dairy_id, actor_id, action, entity_type, entity_id, after_state)
  values (p_dairy_id, (select auth.uid()), 'SETTLEMENT_PAYMENT_RECORDED', 'payment', p_payment_id,
    jsonb_build_object('bill_id', p_bill_id, 'customer_id', p_customer_id, 'amount', p_amount, 'mode', p_mode));
  return jsonb_build_object('payment_id', p_payment_id, 'status', 'RECORDED', 'balance_due', v_balance - p_amount);
end;
$$;

revoke all on function public.generate_settlement_bills(uuid, date, date) from public, anon;
revoke all on function public.finalize_settlement_bill(uuid, uuid) from public, anon;
revoke all on function public.record_settlement_payment(uuid, uuid, uuid, uuid, uuid, numeric, text, text, timestamptz) from public, anon;
grant execute on function public.generate_settlement_bills(uuid, date, date) to authenticated;
grant execute on function public.finalize_settlement_bill(uuid, uuid) to authenticated;
grant execute on function public.record_settlement_payment(uuid, uuid, uuid, uuid, uuid, numeric, text, text, timestamptz) to authenticated;
