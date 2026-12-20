-- Customer number 500 is valid at the boundary for either animal type.
-- The per-dairy numeric uniqueness guard still allows only one customer to use it.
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
  if (new.milk_type = 'COW' and v_number not between 1 and 500)
     or (new.milk_type = 'BUFFALO' and v_number not between 500 and 1000)
     or new.milk_type not in ('COW', 'BUFFALO') then
    raise exception using errcode = '23514', message = 'Customer number is outside the range for this animal type';
  end if;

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
