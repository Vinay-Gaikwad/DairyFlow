alter table public.loans
  add column version integer not null default 1 check (version > 0);

create function private.audit_loan_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.audit_logs (dairy_id, actor_id, action, entity_type, entity_id, before_state, after_state)
  values (
    new.dairy_id,
    (select auth.uid()),
    case when tg_op = 'INSERT' then 'LOAN_CREATED' else 'LOAN_STATUS_CHANGED' end,
    'loan', new.id,
    case when tg_op = 'UPDATE' then to_jsonb(old) else null end,
    to_jsonb(new)
  );
  return new;
end;
$$;

create trigger loans_audit
after insert or update on public.loans
for each row execute function private.audit_loan_change();

create function private.audit_loan_transaction()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.audit_logs (dairy_id, actor_id, action, entity_type, entity_id, after_state)
  values (
    new.dairy_id, new.created_by, 'LOAN_' || new.kind, 'loan_transaction', new.id,
    to_jsonb(new)
  );
  return new;
end;
$$;

create trigger loan_transactions_audit
after insert on public.loan_transactions
for each row execute function private.audit_loan_transaction();

create function private.complete_repaid_loan()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_balance numeric(14, 2);
begin
  if new.kind not in ('MANUAL_PAYMENT', 'COLLECTION_RECOVERY', 'ADJUSTMENT') then
    return new;
  end if;
  select l.principal_amount + coalesce(sum(lt.amount), 0) into v_balance
  from public.loans as l
  left join public.loan_transactions as lt on lt.dairy_id = l.dairy_id and lt.loan_id = l.id
  where l.dairy_id = new.dairy_id and l.id = new.loan_id
  group by l.principal_amount;
  if v_balance = 0 then
    update public.loans set status = 'COMPLETED', version = version + 1
    where dairy_id = new.dairy_id and id = new.loan_id and status in ('ACTIVE', 'PAUSED');
  end if;
  return new;
end;
$$;

create trigger loan_transactions_complete_repaid
after insert on public.loan_transactions
for each row execute function private.complete_repaid_loan();

create function public.create_customer_loan(
  p_loan_id uuid,
  p_dairy_id uuid,
  p_customer_id uuid,
  p_loan_code text,
  p_principal_amount numeric,
  p_reduction_per_collection numeric,
  p_started_on date,
  p_due_on date,
  p_notes text,
  p_idempotency_key uuid
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_prior public.loan_transactions%rowtype;
  v_loan public.loans%rowtype;
begin
  if not private.has_dairy_access(p_dairy_id, array['OWNER', 'MANAGER']) then
    raise exception using errcode = '42501', message = 'Only a dairy owner or manager can create loans';
  end if;
  if p_loan_id is null or p_customer_id is null or p_idempotency_key is null
     or p_loan_code is null or upper(trim(p_loan_code)) !~ '^[A-Z0-9-]{1,32}$'
     or p_principal_amount is null or p_principal_amount <= 0
     or p_reduction_per_collection is null or p_reduction_per_collection < 0
     or p_started_on is null or (p_due_on is not null and p_due_on < p_started_on)
     or length(coalesce(p_notes, '')) > 500 then
    raise exception using errcode = '22023', message = 'Loan details are incomplete or invalid';
  end if;
  if not exists (
    select 1 from public.customers as c
    where c.dairy_id = p_dairy_id and c.id = p_customer_id and c.active
  ) then
    raise exception using errcode = '23503', message = 'Choose an active customer from this dairy';
  end if;

  select * into v_prior from public.loan_transactions as lt
  where lt.dairy_id = p_dairy_id and lt.idempotency_key = p_idempotency_key;
  if found then
    select * into v_loan from public.loans as l
    where l.dairy_id = p_dairy_id and l.id = v_prior.loan_id;
    if v_prior.kind <> 'CREATED' or v_prior.loan_id <> p_loan_id
       or v_loan.customer_id <> p_customer_id or v_loan.loan_code <> upper(trim(p_loan_code))
       or v_loan.principal_amount <> p_principal_amount
       or v_loan.reduction_per_collection <> p_reduction_per_collection
       or v_loan.started_on <> p_started_on or v_loan.due_on is distinct from p_due_on
       or v_loan.notes is distinct from nullif(trim(p_notes), '') then
      raise exception using errcode = '22000', message = 'Loan idempotency key was reused with different details';
    end if;
    return v_loan.id;
  end if;

  insert into public.loans (
    id, dairy_id, customer_id, loan_code, principal_amount,
    reduction_per_collection, started_on, due_on, notes, created_by
  ) values (
    p_loan_id, p_dairy_id, p_customer_id, upper(trim(p_loan_code)), p_principal_amount,
    p_reduction_per_collection, p_started_on, p_due_on, nullif(trim(p_notes), ''), (select auth.uid())
  ) returning * into v_loan;

  insert into public.loan_transactions (
    id, dairy_id, loan_id, idempotency_key, kind, amount, note, created_by
  ) values (
    gen_random_uuid(), p_dairy_id, p_loan_id, p_idempotency_key,
    'CREATED', 0, 'Loan principal recorded', (select auth.uid())
  );
  return v_loan.id;
end;
$$;

create function public.record_customer_loan_payment(
  p_transaction_id uuid,
  p_dairy_id uuid,
  p_loan_id uuid,
  p_idempotency_key uuid,
  p_amount numeric,
  p_note text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_loan public.loans%rowtype;
  v_prior public.loan_transactions%rowtype;
  v_balance numeric(14, 2);
begin
  if not private.has_dairy_access(p_dairy_id, array['OWNER', 'MANAGER']) then
    raise exception using errcode = '42501', message = 'Only a dairy owner or manager can record loan payments';
  end if;
  if p_transaction_id is null or p_idempotency_key is null or p_amount is null or p_amount <= 0
     or length(coalesce(p_note, '')) > 500 then
    raise exception using errcode = '22023', message = 'Loan payment details are incomplete or invalid';
  end if;

  select * into v_prior from public.loan_transactions as lt
  where lt.dairy_id = p_dairy_id and lt.idempotency_key = p_idempotency_key;
  if found then
    if v_prior.id <> p_transaction_id or v_prior.loan_id <> p_loan_id
       or v_prior.kind <> 'MANUAL_PAYMENT' or v_prior.amount <> -p_amount
       or v_prior.note is distinct from nullif(trim(p_note), '') then
      raise exception using errcode = '22000', message = 'Loan payment idempotency key was reused with different details';
    end if;
    return jsonb_build_object('transaction_id', v_prior.id, 'status', 'RECORDED');
  end if;

  select * into v_loan from public.loans as l
  where l.dairy_id = p_dairy_id and l.id = p_loan_id
  for update;
  if not found or v_loan.status not in ('ACTIVE', 'PAUSED') then
    raise exception using errcode = '23503', message = 'Only an active or paused loan can receive a payment';
  end if;
  select v_loan.principal_amount + coalesce(sum(lt.amount), 0) into v_balance
  from public.loan_transactions as lt
  where lt.dairy_id = p_dairy_id and lt.loan_id = p_loan_id;
  if v_balance <= 0 or p_amount > v_balance then
    raise exception using errcode = '22023', message = 'Payment exceeds the outstanding loan balance';
  end if;

  insert into public.loan_transactions (
    id, dairy_id, loan_id, idempotency_key, kind, amount, note, created_by
  ) values (
    p_transaction_id, p_dairy_id, p_loan_id, p_idempotency_key,
    'MANUAL_PAYMENT', -p_amount, nullif(trim(p_note), ''), (select auth.uid())
  );
  return jsonb_build_object('transaction_id', p_transaction_id, 'status', 'RECORDED', 'balance_due', v_balance - p_amount);
end;
$$;

create function public.set_customer_loan_status(
  p_dairy_id uuid,
  p_loan_id uuid,
  p_status text,
  p_expected_version integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_loan public.loans%rowtype;
  v_balance numeric(14, 2);
begin
  if not private.has_dairy_access(p_dairy_id, array['OWNER', 'MANAGER']) then
    raise exception using errcode = '42501', message = 'Only a dairy owner or manager can change loan status';
  end if;
  if p_status is null or p_status not in ('ACTIVE', 'PAUSED', 'COMPLETED', 'CANCELLED') then
    raise exception using errcode = '22023', message = 'Choose a supported loan status';
  end if;
  select * into v_loan from public.loans as l
  where l.dairy_id = p_dairy_id and l.id = p_loan_id
  for update;
  if not found then
    raise exception using errcode = '23503', message = 'Loan not found in this dairy';
  end if;
  if v_loan.status = p_status then
    return jsonb_build_object('loan_id', p_loan_id, 'status', p_status, 'version', v_loan.version);
  end if;
  if v_loan.version <> p_expected_version then
    raise exception using errcode = '40001', message = 'This loan changed on another device. Refresh and try again';
  end if;
  select v_loan.principal_amount + coalesce(sum(lt.amount), 0) into v_balance
  from public.loan_transactions as lt
  where lt.dairy_id = p_dairy_id and lt.loan_id = p_loan_id;

  if p_status = 'COMPLETED' and v_balance <> 0 then
    raise exception using errcode = '22023', message = 'A loan is completed only after its balance reaches zero';
  elsif p_status = 'CANCELLED' and v_loan.status in ('ACTIVE', 'PAUSED') then
    if v_balance > 0 then
      insert into public.loan_transactions (
        id, dairy_id, loan_id, idempotency_key, kind, amount, note, created_by
      ) values (
        gen_random_uuid(), p_dairy_id, p_loan_id, gen_random_uuid(),
        'CANCELLATION', -v_balance, 'Remaining balance cancelled by authorized manager', (select auth.uid())
      );
    end if;
  elsif p_status = 'ACTIVE' and (v_balance <= 0 or v_loan.status in ('COMPLETED', 'CANCELLED')) then
    raise exception using errcode = '22023', message = 'A completed or cancelled loan cannot be reactivated';
  elsif p_status = 'PAUSED' and v_loan.status <> 'ACTIVE' then
    raise exception using errcode = '22023', message = 'Only an active loan can be paused';
  elsif p_status = 'CANCELLED' and v_loan.status not in ('ACTIVE', 'PAUSED') then
    raise exception using errcode = '22023', message = 'Only an active or paused loan can be cancelled';
  end if;

  update public.loans set status = p_status, version = version + 1
  where dairy_id = p_dairy_id and id = p_loan_id
  returning * into v_loan;
  return jsonb_build_object('loan_id', p_loan_id, 'status', p_status, 'version', v_loan.version, 'balance_due', greatest(v_balance, 0));
end;
$$;

revoke all on function public.create_customer_loan(uuid, uuid, uuid, text, numeric, numeric, date, date, text, uuid) from public, anon;
revoke all on function public.record_customer_loan_payment(uuid, uuid, uuid, uuid, numeric, text) from public, anon;
revoke all on function public.set_customer_loan_status(uuid, uuid, text, integer) from public, anon;
grant execute on function public.create_customer_loan(uuid, uuid, uuid, text, numeric, numeric, date, date, text, uuid) to authenticated;
grant execute on function public.record_customer_loan_payment(uuid, uuid, uuid, uuid, numeric, text) to authenticated;
grant execute on function public.set_customer_loan_status(uuid, uuid, text, integer) to authenticated;

revoke insert, update, delete on public.loans, public.loan_transactions from authenticated;
