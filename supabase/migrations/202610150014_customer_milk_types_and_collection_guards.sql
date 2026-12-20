alter table public.customers
  add column if not exists milk_types text[] not null default array['COW']::text[];

update public.customers
set milk_types = array[case when upper(milk_type) = 'BUFFALO' then 'BUFFALO' else 'COW' end]
where milk_types = array['COW']::text[] and upper(milk_type) = 'BUFFALO';

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.customers'::regclass and conname = 'customers_milk_types_valid'
  ) then
    alter table public.customers add constraint customers_milk_types_valid
      check (cardinality(milk_types) between 1 and 2
        and milk_types <@ array['COW', 'BUFFALO']::text[]
        and (cardinality(milk_types) = 1 or milk_types[1] <> milk_types[2]));
  end if;
end;
$$;

create or replace function private.enforce_collection_customer_slot()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_milk_types text[];
begin
  perform pg_advisory_xact_lock(hashtextextended(
    concat_ws(':', new.dairy_id::text, new.customer_id::text, new.collection_date::text, new.shift, new.milk_type), 0));

  select c.milk_types into v_milk_types
  from public.customers as c
  where c.dairy_id = new.dairy_id and c.id = new.customer_id and c.active and c.archived_at is null;
  if not found then
    raise exception using errcode = '23503', message = 'Customer is not active in this dairy';
  end if;
  if not new.milk_type = any(v_milk_types) then
    raise exception using errcode = '23514', message = 'Milk type is not enabled for this customer';
  end if;
  if new.voided_at is null and exists (
    select 1 from public.milk_collections as mc
    where mc.dairy_id = new.dairy_id and mc.customer_id = new.customer_id
      and mc.collection_date = new.collection_date and mc.shift = new.shift
      and mc.milk_type = new.milk_type and mc.voided_at is null
  ) then
    raise exception using errcode = '23505', message = 'A collection already exists for this customer, date, shift and milk type';
  end if;
  return new;
end;
$$;

drop trigger if exists milk_collection_customer_slot_guard on public.milk_collections;
create trigger milk_collection_customer_slot_guard
before insert on public.milk_collections
for each row execute function private.enforce_collection_customer_slot();

create or replace function private.enforce_one_open_customer_loan()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status in ('ACTIVE', 'PAUSED') then
    perform pg_advisory_xact_lock(hashtextextended(concat_ws(':', new.dairy_id::text, new.customer_id::text, 'open-loan'), 0));
    if exists (
      select 1 from public.loans as l
      where l.dairy_id = new.dairy_id and l.customer_id = new.customer_id
        and l.status in ('ACTIVE', 'PAUSED') and l.id <> new.id
    ) then
      raise exception using errcode = '23505', message = 'This customer already has an open reduction account';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists loans_one_open_per_customer on public.loans;
create trigger loans_one_open_per_customer
before insert or update of dairy_id, customer_id, status on public.loans
for each row execute function private.enforce_one_open_customer_loan();

do $$
declare
  t text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array['customers', 'milk_collections', 'rate_charts', 'rate_chart_versions', 'settlement_bills', 'payments', 'loans', 'loan_transactions'] loop
      if to_regclass('public.' || t) is not null and not exists (
        select 1 from pg_publication_tables
        where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t
      ) then
        execute format('alter publication supabase_realtime add table public.%I', t);
      end if;
    end loop;
  end if;
end;
$$;
