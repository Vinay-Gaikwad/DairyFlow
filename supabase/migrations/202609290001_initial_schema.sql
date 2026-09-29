create extension if not exists pgcrypto with schema extensions;

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;
grant usage on schema private to authenticated;

create table public.dairies (
  id uuid primary key default gen_random_uuid(),
  dairy_code text not null unique,
  name text not null,
  owner_name text,
  mobile text,
  address text,
  timezone text not null default 'Asia/Kolkata',
  footer_message text,
  active boolean not null default true,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint dairy_code_format check (dairy_code = upper(trim(dairy_code)) and length(dairy_code) between 3 and 24)
);

create table public.dairy_users (
  dairy_id uuid not null references public.dairies(id),
  user_id uuid not null references auth.users(id),
  role text not null check (role in ('OWNER', 'MANAGER', 'OPERATOR')),
  active boolean not null default true,
  invited_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (dairy_id, user_id)
);

create table public.devices (
  id uuid primary key,
  dairy_id uuid not null references public.dairies(id),
  registered_by uuid not null references auth.users(id),
  platform text not null check (platform in ('WINDOWS', 'ANDROID', 'IOS')),
  label text,
  revoked_at timestamptz,
  last_seen_at timestamptz,
  created_at timestamptz not null default now(),
  unique (dairy_id, id)
);

create table public.customers (
  id uuid primary key default gen_random_uuid(),
  dairy_id uuid not null references public.dairies(id),
  customer_code text not null,
  name text not null,
  mobile text,
  address text,
  milk_type text not null default 'COW',
  joining_date date not null default current_date,
  active boolean not null default true,
  notes text,
  version integer not null default 1 check (version > 0),
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz,
  unique (dairy_id, id),
  unique (dairy_id, customer_code)
);

create table public.rate_charts (
  id uuid primary key default gen_random_uuid(),
  dairy_id uuid not null references public.dairies(id),
  name text not null,
  milk_type text not null,
  basis text not null check (basis in ('FAT', 'SNF', 'FAT_SNF')),
  active boolean not null default false,
  archived_at timestamptz,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (dairy_id, id)
);

create table public.rate_chart_versions (
  id uuid primary key default gen_random_uuid(),
  dairy_id uuid not null,
  rate_chart_id uuid not null,
  version integer not null check (version > 0),
  effective_from timestamptz not null,
  effective_until timestamptz,
  min_fat numeric(6, 3),
  max_fat numeric(6, 3),
  fat_step numeric(6, 3),
  min_snf numeric(6, 3),
  max_snf numeric(6, 3),
  snf_step numeric(6, 3),
  rounding_scale smallint not null default 2 check (rounding_scale between 0 and 4),
  activated_at timestamptz,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  unique (dairy_id, id),
  unique (dairy_id, rate_chart_id, version),
  foreign key (dairy_id, rate_chart_id) references public.rate_charts(dairy_id, id),
  check (effective_until is null or effective_until > effective_from)
);

create table public.rate_chart_entries (
  id uuid primary key default gen_random_uuid(),
  dairy_id uuid not null,
  rate_chart_version_id uuid not null,
  fat numeric(6, 3),
  snf numeric(6, 3),
  rate numeric(10, 4) not null check (rate >= 0),
  created_at timestamptz not null default now(),
  foreign key (dairy_id, rate_chart_version_id) references public.rate_chart_versions(dairy_id, id),
  check (fat is null or fat >= 0),
  check (snf is null or snf >= 0)
);

create unique index rate_entry_fat_unique on public.rate_chart_entries(dairy_id, rate_chart_version_id, fat) where fat is not null and snf is null;
create unique index rate_entry_snf_unique on public.rate_chart_entries(dairy_id, rate_chart_version_id, snf) where snf is not null and fat is null;
create unique index rate_entry_matrix_unique on public.rate_chart_entries(dairy_id, rate_chart_version_id, fat, snf) where fat is not null and snf is not null;

create table public.milk_collections (
  id uuid primary key,
  dairy_id uuid not null references public.dairies(id),
  customer_id uuid not null,
  device_id uuid not null,
  created_by uuid not null references auth.users(id),
  idempotency_key uuid not null,
  receipt_number text not null,
  collection_date date not null,
  collection_time time not null,
  shift text not null check (shift in ('MORNING', 'EVENING')),
  milk_type text not null,
  quantity_liters numeric(10, 3) not null check (quantity_liters > 0),
  fat numeric(6, 3) not null check (fat >= 0),
  snf numeric(6, 3),
  clr numeric(7, 3),
  rate_chart_id uuid not null,
  rate_chart_version_id uuid not null,
  rate_chart_version integer not null check (rate_chart_version > 0),
  rate numeric(10, 4) not null check (rate >= 0),
  gross_amount numeric(14, 2) not null check (gross_amount >= 0),
  bonus numeric(14, 2) not null default 0 check (bonus >= 0),
  reduction numeric(14, 2) not null default 0 check (reduction >= 0),
  loan_recovery numeric(14, 2) not null default 0 check (loan_recovery >= 0),
  other_adjustment numeric(14, 2) not null default 0,
  net_amount numeric(14, 2) not null,
  voided_at timestamptz,
  voided_by uuid references auth.users(id),
  void_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (dairy_id, id),
  unique (dairy_id, idempotency_key),
  unique (dairy_id, receipt_number),
  foreign key (dairy_id, customer_id) references public.customers(dairy_id, id),
  foreign key (dairy_id, device_id) references public.devices(dairy_id, id),
  foreign key (dairy_id, rate_chart_id) references public.rate_charts(dairy_id, id),
  foreign key (dairy_id, rate_chart_version_id) references public.rate_chart_versions(dairy_id, id),
  check ((voided_at is null and voided_by is null) or (voided_at is not null and voided_by is not null))
);

create table public.billing_periods (
  id uuid primary key default gen_random_uuid(),
  dairy_id uuid not null references public.dairies(id),
  starts_on date not null,
  ends_on date not null,
  config_version integer not null default 1,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  unique (dairy_id, id),
  unique (dairy_id, starts_on, ends_on),
  check (ends_on >= starts_on)
);

create table public.settlement_bills (
  id uuid primary key default gen_random_uuid(),
  dairy_id uuid not null,
  period_id uuid not null,
  customer_id uuid not null,
  bill_number text not null,
  generated_at timestamptz not null default now(),
  state text not null default 'DRAFT' check (state in ('DRAFT', 'FINALIZED', 'VOIDED')),
  total_liters numeric(14, 3) not null default 0,
  gross_amount numeric(14, 2) not null default 0,
  bonus numeric(14, 2) not null default 0,
  reductions numeric(14, 2) not null default 0,
  loan_recovery numeric(14, 2) not null default 0,
  other_adjustment numeric(14, 2) not null default 0,
  net_payable numeric(14, 2) not null default 0,
  previous_balance numeric(14, 2) not null default 0,
  version integer not null default 1,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  unique (dairy_id, id),
  unique (dairy_id, period_id, customer_id),
  unique (dairy_id, bill_number),
  foreign key (dairy_id, period_id) references public.billing_periods(dairy_id, id),
  foreign key (dairy_id, customer_id) references public.customers(dairy_id, id)
);

create table public.settlement_bill_items (
  id uuid primary key default gen_random_uuid(),
  dairy_id uuid not null,
  bill_id uuid not null,
  collection_id uuid not null,
  snapshot jsonb not null,
  created_at timestamptz not null default now(),
  foreign key (dairy_id, bill_id) references public.settlement_bills(dairy_id, id),
  foreign key (dairy_id, collection_id) references public.milk_collections(dairy_id, id),
  unique (dairy_id, bill_id, collection_id)
);

create table public.payments (
  id uuid primary key,
  dairy_id uuid not null,
  bill_id uuid not null,
  customer_id uuid not null,
  idempotency_key uuid not null,
  amount numeric(14, 2) not null check (amount > 0),
  mode text not null check (mode in ('CASH', 'UPI', 'BANK_TRANSFER', 'CHEQUE', 'OTHER')),
  reference text,
  paid_at timestamptz not null,
  created_by uuid not null references auth.users(id),
  reverses_payment_id uuid,
  created_at timestamptz not null default now(),
  foreign key (dairy_id, bill_id) references public.settlement_bills(dairy_id, id),
  foreign key (dairy_id, customer_id) references public.customers(dairy_id, id),
  foreign key (dairy_id, reverses_payment_id) references public.payments(dairy_id, id),
  unique (dairy_id, idempotency_key),
  unique (dairy_id, id)
);

create table public.loans (
  id uuid primary key default gen_random_uuid(),
  dairy_id uuid not null,
  customer_id uuid not null,
  loan_code text not null,
  principal_amount numeric(14, 2) not null check (principal_amount > 0),
  reduction_per_collection numeric(14, 2) not null default 0 check (reduction_per_collection >= 0),
  started_on date not null,
  due_on date,
  status text not null default 'ACTIVE' check (status in ('ACTIVE', 'COMPLETED', 'PAUSED', 'CANCELLED')),
  notes text,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  unique (dairy_id, id),
  unique (dairy_id, loan_code),
  foreign key (dairy_id, customer_id) references public.customers(dairy_id, id)
);

create table public.loan_transactions (
  id uuid primary key,
  dairy_id uuid not null,
  loan_id uuid not null,
  collection_id uuid,
  idempotency_key uuid not null,
  kind text not null check (kind in ('CREATED', 'MANUAL_PAYMENT', 'COLLECTION_RECOVERY', 'ADJUSTMENT', 'CANCELLATION', 'REVERSAL')),
  amount numeric(14, 2) not null,
  note text,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  foreign key (dairy_id, loan_id) references public.loans(dairy_id, id),
  foreign key (dairy_id, collection_id) references public.milk_collections(dairy_id, id),
  unique (dairy_id, idempotency_key),
  unique (dairy_id, id)
);

create table public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  dairy_id uuid not null references public.dairies(id),
  actor_id uuid references auth.users(id),
  device_id uuid,
  action text not null,
  entity_type text not null,
  entity_id uuid,
  before_state jsonb,
  after_state jsonb,
  created_at timestamptz not null default now(),
  foreign key (dairy_id, device_id) references public.devices(dairy_id, id)
);

create table public.sync_receipts (
  dairy_id uuid not null references public.dairies(id),
  operation_id uuid not null,
  payload_hash text not null,
  entity_type text not null,
  entity_id uuid not null,
  response jsonb not null,
  created_at timestamptz not null default now(),
  primary key (dairy_id, operation_id)
);

create index customers_name_search_idx on public.customers (dairy_id, lower(name)) where archived_at is null;
create index customers_mobile_idx on public.customers (dairy_id, mobile) where mobile is not null;
create index rate_versions_chart_effective_idx on public.rate_chart_versions (dairy_id, rate_chart_id, effective_from desc);
create unique index one_active_rate_chart_per_milk_type_idx
  on public.rate_charts (dairy_id, milk_type)
  where active and archived_at is null;
create index rate_entries_lookup_idx on public.rate_chart_entries (dairy_id, rate_chart_version_id, fat, snf);
create index milk_collections_date_idx on public.milk_collections (dairy_id, collection_date desc, id);
create index milk_collections_customer_date_idx on public.milk_collections (dairy_id, customer_id, collection_date desc, id);
create index milk_collections_receipt_idx on public.milk_collections (dairy_id, receipt_number);
create index settlement_bills_period_idx on public.settlement_bills (dairy_id, period_id, customer_id);
create index payments_bill_date_idx on public.payments (dairy_id, bill_id, paid_at desc);
create index loans_customer_status_idx on public.loans (dairy_id, customer_id, status);
create index loan_transactions_ledger_idx on public.loan_transactions (dairy_id, loan_id, created_at, id);
create index audit_logs_recent_idx on public.audit_logs (dairy_id, created_at desc);

create function private.has_dairy_access(p_dairy_id uuid, p_roles text[] default null)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.dairy_users as du
    where du.dairy_id = p_dairy_id
      and du.user_id = (select auth.uid())
      and du.active
      and (p_roles is null or du.role = any (p_roles))
  );
$$;
revoke all on function private.has_dairy_access(uuid, text[]) from public, anon;
grant execute on function private.has_dairy_access(uuid, text[]) to authenticated;

create function public.lookup_dairy_code(p_dairy_code text)
returns table (dairy_id uuid, dairy_name text)
language sql
stable
security definer
set search_path = ''
as $$
  select d.id, d.name
  from public.dairies as d
  where d.active and d.archived_at is null
    and d.dairy_code = upper(trim(p_dairy_code))
  limit 1;
$$;
revoke all on function public.lookup_dairy_code(text) from public;
grant execute on function public.lookup_dairy_code(text) to anon, authenticated;

create function private.prevent_collection_rewrite()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.voided_at is not null then
    raise exception 'A voided collection cannot be changed';
  end if;
  if (to_jsonb(new) - array['updated_at', 'voided_at', 'voided_by', 'void_reason'])
     is distinct from (to_jsonb(old) - array['updated_at', 'voided_at', 'voided_by', 'void_reason']) then
    raise exception 'Financial collection values are immutable; use a correction or void event';
  end if;
  if new.voided_at is null or new.voided_by is distinct from (select auth.uid()) or nullif(trim(new.void_reason), '') is null then
    raise exception 'Voiding requires the current user and a reason';
  end if;
  new.updated_at := now();
  return new;
end;
$$;

create trigger milk_collections_immutable
before update on public.milk_collections
for each row execute function private.prevent_collection_rewrite();

create function private.audit_collection_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.audit_logs (dairy_id, actor_id, device_id, action, entity_type, entity_id, before_state, after_state)
  values (
    new.dairy_id,
    (select auth.uid()),
    new.device_id,
    case when tg_op = 'INSERT' then 'COLLECTION_CREATED' else 'COLLECTION_VOIDED' end,
    'milk_collection',
    new.id,
    case when tg_op = 'UPDATE' then to_jsonb(old) else null end,
    to_jsonb(new)
  );
  return new;
end;
$$;

create trigger milk_collections_audit
after insert or update on public.milk_collections
for each row execute function private.audit_collection_change();

create function public.sync_milk_collection(p_operation_id uuid, p_collection jsonb)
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
  v_effective_from timestamptz;
  v_effective_until timestamptz;
  v_dairy_timezone text;
  v_event_at timestamptz;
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

  select rc.basis, rc.milk_type, rcv.version, rcv.effective_from, rcv.effective_until, d.timezone
  into v_basis, v_chart_milk_type, v_chart_version, v_effective_from, v_effective_until, v_dairy_timezone
  from public.rate_charts as rc
  join public.rate_chart_versions as rcv
    on rcv.dairy_id = rc.dairy_id and rcv.rate_chart_id = rc.id
  join public.dairies as d on d.id = rc.dairy_id
  where rc.dairy_id = v_dairy_id and rc.id = v_chart_id and rcv.id = v_version_id;
  if not found or v_chart_milk_type <> v_milk_type then
    raise exception using errcode = '23503', message = 'Rate chart version does not match this collection';
  end if;
  v_event_at := ((v_collection_date::text || ' ' || v_collection_time::text)::timestamp at time zone v_dairy_timezone);
  if v_event_at < v_effective_from or (v_effective_until is not null and v_event_at >= v_effective_until) then
    raise exception using errcode = '22023', message = 'Rate chart version was not effective at collection time';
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

do $$
declare
  table_name text;
begin
  foreach table_name in array array[
    'dairies', 'dairy_users', 'devices', 'customers', 'rate_charts', 'rate_chart_versions',
    'rate_chart_entries', 'milk_collections', 'billing_periods', 'settlement_bills',
    'settlement_bill_items', 'payments', 'loans', 'loan_transactions', 'audit_logs', 'sync_receipts'
  ] loop
    execute format('alter table public.%I enable row level security', table_name);
  end loop;
end;
$$;

grant select on public.dairies, public.dairy_users, public.devices, public.customers,
  public.rate_charts, public.rate_chart_versions, public.rate_chart_entries,
  public.milk_collections, public.billing_periods, public.settlement_bills,
  public.settlement_bill_items, public.payments, public.loans, public.loan_transactions,
  public.audit_logs, public.sync_receipts to authenticated;

grant insert, update on public.devices, public.customers, public.rate_charts,
  public.milk_collections, public.billing_periods, public.settlement_bills,
  public.settlement_bill_items, public.payments, public.loans, public.loan_transactions
  to authenticated;
revoke insert, delete on public.milk_collections from authenticated;

create policy dairy_member_read on public.dairies for select to authenticated
  using ((select private.has_dairy_access(id)));
create policy membership_self_read on public.dairy_users for select to authenticated
  using (user_id = (select auth.uid()) or (select private.has_dairy_access(dairy_id, array['OWNER'])));
create policy device_member_read on public.devices for select to authenticated
  using ((select private.has_dairy_access(dairy_id)));
create policy device_register on public.devices for insert to authenticated
  with check (registered_by = (select auth.uid()) and (select private.has_dairy_access(dairy_id)));
create policy device_owner_update on public.devices for update to authenticated
  using ((select private.has_dairy_access(dairy_id, array['OWNER', 'MANAGER'])))
  with check ((select private.has_dairy_access(dairy_id, array['OWNER', 'MANAGER'])));

create policy customers_member_read on public.customers for select to authenticated
  using ((select private.has_dairy_access(dairy_id)));
create policy customers_manager_insert on public.customers for insert to authenticated
  with check (created_by = (select auth.uid()) and (select private.has_dairy_access(dairy_id, array['OWNER', 'MANAGER'])));
create policy customers_manager_update on public.customers for update to authenticated
  using ((select private.has_dairy_access(dairy_id, array['OWNER', 'MANAGER'])))
  with check ((select private.has_dairy_access(dairy_id, array['OWNER', 'MANAGER'])));

create policy rate_charts_member_read on public.rate_charts for select to authenticated
  using ((select private.has_dairy_access(dairy_id)));
create policy rate_charts_manager_insert on public.rate_charts for insert to authenticated
  with check ((select private.has_dairy_access(dairy_id, array['OWNER', 'MANAGER'])));
create policy rate_charts_manager_update on public.rate_charts for update to authenticated
  using ((select private.has_dairy_access(dairy_id, array['OWNER', 'MANAGER'])))
  with check ((select private.has_dairy_access(dairy_id, array['OWNER', 'MANAGER'])));

create policy rate_versions_member_read on public.rate_chart_versions for select to authenticated
  using ((select private.has_dairy_access(dairy_id)));
create policy rate_versions_manager_insert on public.rate_chart_versions for insert to authenticated
  with check ((select private.has_dairy_access(dairy_id, array['OWNER', 'MANAGER'])));
create policy rate_entries_member_read on public.rate_chart_entries for select to authenticated
  using ((select private.has_dairy_access(dairy_id)));
create policy rate_entries_manager_insert on public.rate_chart_entries for insert to authenticated
  with check ((select private.has_dairy_access(dairy_id, array['OWNER', 'MANAGER'])));

create policy collections_member_read on public.milk_collections for select to authenticated
  using ((select private.has_dairy_access(dairy_id)));
create policy collections_operator_insert on public.milk_collections for insert to authenticated
  with check (created_by = (select auth.uid()) and (select private.has_dairy_access(dairy_id, array['OWNER', 'MANAGER', 'OPERATOR'])));
create policy collections_manager_void on public.milk_collections for update to authenticated
  using ((select private.has_dairy_access(dairy_id, array['OWNER', 'MANAGER'])))
  with check ((select private.has_dairy_access(dairy_id, array['OWNER', 'MANAGER'])));

create policy periods_member_read on public.billing_periods for select to authenticated
  using ((select private.has_dairy_access(dairy_id)));
create policy periods_manager_insert on public.billing_periods for insert to authenticated
  with check ((select private.has_dairy_access(dairy_id, array['OWNER', 'MANAGER'])));
create policy bills_member_read on public.settlement_bills for select to authenticated
  using ((select private.has_dairy_access(dairy_id)));
create policy bills_manager_insert on public.settlement_bills for insert to authenticated
  with check ((select private.has_dairy_access(dairy_id, array['OWNER', 'MANAGER'])));
create policy bills_manager_update on public.settlement_bills for update to authenticated
  using ((select private.has_dairy_access(dairy_id, array['OWNER', 'MANAGER'])))
  with check ((select private.has_dairy_access(dairy_id, array['OWNER', 'MANAGER'])));
create policy bill_items_member_read on public.settlement_bill_items for select to authenticated
  using ((select private.has_dairy_access(dairy_id)));
create policy bill_items_manager_insert on public.settlement_bill_items for insert to authenticated
  with check ((select private.has_dairy_access(dairy_id, array['OWNER', 'MANAGER'])));

create policy payments_member_read on public.payments for select to authenticated
  using ((select private.has_dairy_access(dairy_id)));
create policy payments_manager_insert on public.payments for insert to authenticated
  with check (created_by = (select auth.uid()) and (select private.has_dairy_access(dairy_id, array['OWNER', 'MANAGER'])));
create policy loans_member_read on public.loans for select to authenticated
  using ((select private.has_dairy_access(dairy_id)));
create policy loans_manager_insert on public.loans for insert to authenticated
  with check ((select private.has_dairy_access(dairy_id, array['OWNER', 'MANAGER'])));
create policy loans_manager_update on public.loans for update to authenticated
  using ((select private.has_dairy_access(dairy_id, array['OWNER', 'MANAGER'])))
  with check ((select private.has_dairy_access(dairy_id, array['OWNER', 'MANAGER'])));
create policy loan_transactions_member_read on public.loan_transactions for select to authenticated
  using ((select private.has_dairy_access(dairy_id)));
create policy loan_transactions_manager_insert on public.loan_transactions for insert to authenticated
  with check (created_by = (select auth.uid()) and (select private.has_dairy_access(dairy_id, array['OWNER', 'MANAGER'])));

create policy audit_manager_read on public.audit_logs for select to authenticated
  using ((select private.has_dairy_access(dairy_id, array['OWNER', 'MANAGER'])));
create policy sync_receipt_member_read on public.sync_receipts for select to authenticated
  using ((select private.has_dairy_access(dairy_id)));

create function public.dashboard_metrics(p_dairy_id uuid, p_collection_date date)
returns table (
  active_customers bigint,
  total_customers bigint,
  total_liters numeric,
  total_payable numeric,
  morning_liters numeric,
  evening_liters numeric,
  cow_liters numeric,
  buffalo_liters numeric,
  collection_count bigint
)
language sql
stable
security invoker
set search_path = ''
as $$
  select
    (select count(*) from public.customers c where c.dairy_id = p_dairy_id and c.active and c.archived_at is null),
    (select count(*) from public.customers c where c.dairy_id = p_dairy_id),
    coalesce(sum(mc.quantity_liters), 0),
    coalesce(sum(mc.net_amount), 0),
    coalesce(sum(mc.quantity_liters) filter (where mc.shift = 'MORNING'), 0),
    coalesce(sum(mc.quantity_liters) filter (where mc.shift = 'EVENING'), 0),
    coalesce(sum(mc.quantity_liters) filter (where mc.milk_type = 'COW'), 0),
    coalesce(sum(mc.quantity_liters) filter (where mc.milk_type = 'BUFFALO'), 0),
    count(mc.id)
  from public.milk_collections mc
  where mc.dairy_id = p_dairy_id
    and mc.collection_date = p_collection_date
    and mc.voided_at is null;
$$;
revoke all on function public.dashboard_metrics(uuid, date) from public, anon;
grant execute on function public.dashboard_metrics(uuid, date) to authenticated;
