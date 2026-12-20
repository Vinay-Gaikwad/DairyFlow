create or replace function public.generate_customer_settlement_bill(
  p_dairy_id uuid,
  p_customer_id uuid,
  p_starts_on date,
  p_ends_on date
)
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
  v_billing_mode text;
begin
  if not private.has_dairy_access(p_dairy_id, array['OWNER', 'MANAGER']) then
    raise exception using errcode = '42501', message = 'Only a dairy owner or manager can generate bills';
  end if;
  if not exists (select 1 from public.customers c where c.dairy_id = p_dairy_id and c.id = p_customer_id) then
    raise exception using errcode = '23503', message = 'Choose a customer from this dairy';
  end if;
  if p_starts_on is null or p_ends_on is null then
    raise exception using errcode = '22023', message = 'Choose a valid 10-day period';
  end if;
  select d.billing_mode into v_billing_mode from public.dairies d where d.id = p_dairy_id;
  if v_billing_mode = 'CUSTOM' then
    if p_ends_on < p_starts_on or p_ends_on > p_starts_on + 30 then
      raise exception using errcode = '22023', message = 'Choose a valid period of up to 31 days';
    end if;
  else
    v_period_day := extract(day from p_starts_on);
    if v_period_day in (1, 11) then
      v_expected_end := p_starts_on + 9;
    elsif v_period_day = 21 then
      v_expected_end := (date_trunc('month', p_starts_on::timestamp) + interval '1 month - 1 day')::date;
    else
      raise exception using errcode = '22023', message = 'A 10-day period must start on the 1st, 11th, or 21st';
    end if;
    if p_ends_on <> v_expected_end then
      raise exception using errcode = '22023', message = 'The period end date does not match the selected 10-day cycle';
    end if;
  end if;

  insert into public.billing_periods (dairy_id, starts_on, ends_on, created_by)
  values (p_dairy_id, p_starts_on, p_ends_on, (select auth.uid()))
  on conflict (dairy_id, starts_on, ends_on) do nothing;
  select bp.id into v_period_id from public.billing_periods bp
  where bp.dairy_id = p_dairy_id and bp.starts_on = p_starts_on and bp.ends_on = p_ends_on
  for update;

  update public.settlement_bills sb set state = 'VOIDED', version = version + 1
  where sb.dairy_id = p_dairy_id and sb.period_id = v_period_id and sb.customer_id = p_customer_id and sb.state = 'DRAFT'
    and not exists (
      select 1 from public.milk_collections mc where mc.dairy_id = p_dairy_id and mc.customer_id = p_customer_id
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
    from public.milk_collections mc
    where mc.dairy_id = p_dairy_id and mc.customer_id = p_customer_id
      and mc.collection_date between p_starts_on and p_ends_on and mc.voided_at is null
    group by mc.customer_id
  loop
    select greatest(coalesce(sb.net_payable + sb.previous_balance - coalesce(sum(p.amount), 0), 0), 0)
      into v_previous_balance
    from public.settlement_bills sb
    join public.billing_periods bp on bp.dairy_id = sb.dairy_id and bp.id = sb.period_id
    left join public.payments p on p.dairy_id = sb.dairy_id and p.bill_id = sb.id
    where sb.dairy_id = p_dairy_id and sb.customer_id = p_customer_id
      and sb.state = 'FINALIZED' and bp.starts_on < p_starts_on
    group by sb.id, sb.net_payable, sb.previous_balance, bp.starts_on
    order by bp.starts_on desc limit 1;
    v_previous_balance := coalesce(v_previous_balance, 0);

    insert into public.settlement_bills (
      dairy_id, period_id, customer_id, bill_number, state, total_liters,
      gross_amount, bonus, reductions, loan_recovery, other_adjustment,
      net_payable, previous_balance, version, created_by
    ) values (
      p_dairy_id, v_period_id, p_customer_id,
      'DF-' || to_char(p_starts_on, 'YYYYMMDD') || '-' || left(replace(p_customer_id::text, '-', ''), 12),
      'DRAFT', v_customer.total_liters, v_customer.gross_amount, v_customer.bonus,
      v_customer.reductions, v_customer.loan_recovery, v_customer.other_adjustment,
      v_customer.net_payable, v_previous_balance, 1, (select auth.uid())
    )
    on conflict (dairy_id, period_id, customer_id) do update set
      state = 'DRAFT', total_liters = excluded.total_liters,
      gross_amount = excluded.gross_amount, bonus = excluded.bonus,
      reductions = excluded.reductions, loan_recovery = excluded.loan_recovery,
      other_adjustment = excluded.other_adjustment, net_payable = excluded.net_payable,
      previous_balance = excluded.previous_balance, version = settlement_bills.version + 1, generated_at = now()
    where settlement_bills.state in ('DRAFT', 'VOIDED')
    returning id into v_bill_id;

    if v_bill_id is null then
      return 0;
    end if;
    delete from public.settlement_bill_items where dairy_id = p_dairy_id and bill_id = v_bill_id;
    insert into public.settlement_bill_items (dairy_id, bill_id, collection_id, snapshot)
    select p_dairy_id, v_bill_id, mc.id, to_jsonb(mc)
    from public.milk_collections mc
    where mc.dairy_id = p_dairy_id and mc.customer_id = p_customer_id
      and mc.collection_date between p_starts_on and p_ends_on and mc.voided_at is null
    order by mc.collection_date, mc.collection_time, mc.receipt_number;

    insert into public.audit_logs (dairy_id, actor_id, action, entity_type, entity_id, after_state)
    values (p_dairy_id, (select auth.uid()), 'CUSTOMER_SETTLEMENT_BILL_GENERATED', 'settlement_bill', v_bill_id,
      jsonb_build_object('customer_id', p_customer_id, 'starts_on', p_starts_on, 'ends_on', p_ends_on));
    return 1;
  end loop;
  return 0;
end;
$$;

revoke all on function public.generate_customer_settlement_bill(uuid, uuid, date, date) from public, anon;
grant execute on function public.generate_customer_settlement_bill(uuid, uuid, date, date) to authenticated;
