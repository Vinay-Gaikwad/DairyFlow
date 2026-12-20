-- Phase 3: one animal type per customer. Preserve historical collection rows,
-- but use the customer's canonical milk_type for all new collections.
update public.customers
set milk_type = case when upper(milk_type) = 'BUFFALO' then 'BUFFALO' else 'COW' end,
    milk_types = array[case when upper(milk_type) = 'BUFFALO' then 'BUFFALO' else 'COW' end]
where milk_type not in ('COW', 'BUFFALO')
   or milk_types <> array[milk_type];

alter table public.customers drop constraint if exists customers_milk_types_valid;
alter table public.customers add constraint customers_single_milk_type
  check (milk_type in ('COW', 'BUFFALO') and milk_types = array[milk_type]);

create or replace function private.enforce_customer_number_range()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_number integer;
begin
  if new.customer_code !~ '^[0-9]{1,4}$' then
    raise exception using errcode = '23514', message = 'Customer number must contain only digits';
  end if;
  v_number := new.customer_code::integer;
  if (new.milk_type = 'COW' and v_number not between 1 and 499)
     or (new.milk_type = 'BUFFALO' and v_number not between 500 and 1000)
     or new.milk_type not in ('COW', 'BUFFALO') then
    raise exception using errcode = '23514', message = 'Customer number is outside the range for this animal type';
  end if;

  -- The existing text unique constraint cannot distinguish 001 from 1.
  -- Serialize assignments per dairy and compare their numeric meanings.
  perform pg_advisory_xact_lock(hashtextextended(new.dairy_id::text || ':customer-number', 0));
  if exists (
    select 1 from public.customers as c
    where c.dairy_id = new.dairy_id and c.id <> new.id
      and case when c.customer_code ~ '^[0-9]{1,4}$' then c.customer_code::integer else null end = v_number
  ) then
    raise exception using errcode = '23505', message = 'This customer number is already used in this dairy';
  end if;
  return new;
end;
$$;

drop trigger if exists customers_number_range_guard on public.customers;
create trigger customers_number_range_guard
before insert or update of dairy_id, customer_code, milk_type on public.customers
for each row execute function private.enforce_customer_number_range();

create or replace function private.enforce_collection_customer_slot()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_milk_type text;
begin
  -- Voiding an old collection remains possible after a customer is archived.
  if new.voided_at is not null then return new; end if;

  perform pg_advisory_xact_lock(hashtextextended(
    concat_ws(':', new.dairy_id::text, new.customer_id::text, new.collection_date::text, new.shift, new.milk_type), 0));

  select c.milk_type into v_milk_type
  from public.customers as c
  where c.dairy_id = new.dairy_id and c.id = new.customer_id and c.active and c.archived_at is null;
  if not found then
    raise exception using errcode = '23503', message = 'Customer is not active in this dairy';
  end if;
  if new.milk_type <> v_milk_type then
    raise exception using errcode = '23514', message = 'Milk type does not match this customer';
  end if;
  if exists (
    select 1 from public.milk_collections as mc
    where mc.dairy_id = new.dairy_id and mc.customer_id = new.customer_id
      and mc.collection_date = new.collection_date and mc.shift = new.shift
      and mc.milk_type = new.milk_type and mc.voided_at is null
      and mc.id <> new.id
  ) then
    raise exception using errcode = '23505', message = 'A collection already exists for this customer, date, shift and milk type';
  end if;
  return new;
end;
$$;

drop trigger if exists milk_collection_customer_slot_guard on public.milk_collections;
create trigger milk_collection_customer_slot_guard
before insert or update of dairy_id, customer_id, collection_date, shift, milk_type, voided_at
on public.milk_collections
for each row execute function private.enforce_collection_customer_slot();
