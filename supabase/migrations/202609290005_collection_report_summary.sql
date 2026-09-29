create function public.collection_report_summary(
  p_dairy_id uuid,
  p_starts_on date,
  p_ends_on date,
  p_customer_id uuid,
  p_group_by text
)
returns table (
  report_key text,
  report_label text,
  collection_count bigint,
  quantity_liters numeric,
  gross_amount numeric,
  loan_recovery numeric,
  net_amount numeric
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not private.has_dairy_access(p_dairy_id, array['OWNER', 'MANAGER']) then
    raise exception using errcode = '42501', message = 'Only a dairy owner or manager can run collection reports';
  end if;
  if p_starts_on is null or p_ends_on is null or p_starts_on > p_ends_on
     or p_ends_on - p_starts_on > 3660
     or p_group_by is null or p_group_by not in ('customer', 'date', 'shift', 'milkType') then
    raise exception using errcode = '22023', message = 'Choose a valid date range and report grouping';
  end if;

  return query
  with filtered as (
    select mc.collection_date, mc.customer_id::text as customer_key,
      c.customer_code, c.name as customer_name, mc.shift, mc.milk_type,
      mc.quantity_liters, mc.gross_amount, mc.loan_recovery, mc.net_amount
    from public.milk_collections as mc
    join public.customers as c on c.dairy_id = mc.dairy_id and c.id = mc.customer_id
    where mc.dairy_id = p_dairy_id
      and mc.collection_date between p_starts_on and p_ends_on
      and mc.voided_at is null
      and (p_customer_id is null or mc.customer_id = p_customer_id)
  )
  select
    case p_group_by
      when 'customer' then f.customer_key
      when 'date' then f.collection_date::text
      when 'shift' then f.shift
      else f.milk_type
    end,
    case p_group_by
      when 'customer' then f.customer_code || ' · ' || f.customer_name
      when 'date' then to_char(f.collection_date, 'DD/MM/YYYY')
      when 'shift' then f.shift
      else f.milk_type
    end,
    count(*)::bigint,
    sum(f.quantity_liters),
    sum(f.gross_amount),
    sum(f.loan_recovery),
    sum(f.net_amount)
  from filtered as f
  group by 1, 2
  order by case when p_group_by = 'date' then min(f.collection_date) end, 2;
end;
$$;

revoke all on function public.collection_report_summary(uuid, date, date, uuid, text) from public, anon;
grant execute on function public.collection_report_summary(uuid, date, date, uuid, text) to authenticated;
