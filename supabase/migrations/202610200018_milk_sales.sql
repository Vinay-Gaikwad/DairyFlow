-- Walk-in milk sales are separate from producer collections and settlement bills.
create table public.milk_sales (
  id uuid primary key,
  dairy_id uuid not null references public.dairies(id),
  device_id uuid not null,
  receipt_number text not null,
  sold_at timestamptz not null,
  sale_date date not null,
  milk_type text not null check (milk_type in ('COW', 'BUFFALO')),
  quantity_liters numeric(12,3) not null check (quantity_liters > 0),
  rate numeric(12,2) not null check (rate > 0),
  total_amount numeric(14,2) not null check (total_amount > 0),
  note text check (length(note) <= 120),
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  voided_at timestamptz,
  voided_by uuid references auth.users(id),
  void_reason text,
  unique (dairy_id, receipt_number),
  unique (dairy_id, id),
  foreign key (dairy_id, device_id) references public.devices(dairy_id, id)
);
create index milk_sales_date_idx on public.milk_sales(dairy_id, sale_date desc, sold_at desc);
alter table public.milk_sales enable row level security;
grant select on public.milk_sales to authenticated;
revoke insert, update, delete on public.milk_sales from anon, authenticated;
create policy milk_sales_member_read on public.milk_sales for select to authenticated
  using ((select private.has_dairy_access(dairy_id)));

create function public.sync_milk_sale(p_operation_id uuid, p_sale jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_dairy_id uuid := (p_sale ->> 'dairy_id')::uuid;
  v_id uuid := (p_sale ->> 'id')::uuid;
  v_device_id uuid := (p_sale ->> 'device_id')::uuid;
  v_user_id uuid := (select auth.uid());
  v_receipt_number text := p_sale ->> 'receipt_number';
  v_sold_at timestamptz := (p_sale ->> 'sold_at')::timestamptz;
  v_sale_date date := (p_sale ->> 'sale_date')::date;
  v_milk_type text := p_sale ->> 'milk_type';
  v_quantity numeric := (p_sale ->> 'quantity_liters')::numeric;
  v_rate numeric := (p_sale ->> 'rate')::numeric;
  v_total numeric := (p_sale ->> 'total_amount')::numeric;
  v_note text := nullif(trim(p_sale ->> 'note'), '');
  v_payload_hash text := encode(extensions.digest(convert_to(p_sale::text, 'UTF8'), 'sha256'), 'hex');
  v_prior public.sync_receipts%rowtype;
  v_existing public.milk_sales%rowtype;
  v_response jsonb;
begin
  if p_operation_id is null or v_dairy_id is null or v_id is null or v_device_id is null
    or v_user_id is null or not private.has_dairy_access(v_dairy_id, array['OWNER', 'MANAGER', 'OPERATOR']) then
    raise exception using errcode = '42501', message = 'Dairy membership is required';
  end if;
  if not exists (select 1 from public.devices d where d.dairy_id = v_dairy_id and d.id = v_device_id and d.revoked_at is null) then
    raise exception using errcode = '42501', message = 'This device is not authorized to sync';
  end if;
  if v_receipt_number is null or length(v_receipt_number) > 80 or v_receipt_number !~ '^S-[0-9]{8}-[a-f0-9]{8}-[0-9]{4,}$'
    or v_sold_at is null or v_sale_date is null or v_sale_date <> (v_sold_at at time zone 'Asia/Kolkata')::date
    or v_milk_type not in ('COW', 'BUFFALO') or v_quantity is null or v_quantity <= 0 or v_quantity > 99999999
    or v_rate is null or v_rate <= 0 or v_rate > 99999999 or v_total is null
    or v_total <> round(v_quantity * v_rate, 2) or length(v_note) > 120 then
    raise exception using errcode = '22023', message = 'Invalid milk sale details';
  end if;

  select * into v_prior from public.sync_receipts where dairy_id = v_dairy_id and operation_id = p_operation_id;
  if found then
    if v_prior.payload_hash <> v_payload_hash or v_prior.entity_id <> v_id or v_prior.entity_type <> 'milk_sale' then
      raise exception using errcode = '22000', message = 'Operation ID was reused for another sale';
    end if;
    return v_prior.response;
  end if;
  select * into v_existing from public.milk_sales where dairy_id = v_dairy_id and id = v_id;
  if found then
    if v_existing.receipt_number <> v_receipt_number or v_existing.total_amount <> v_total then
      raise exception using errcode = '23505', message = 'Sale ID already belongs to another receipt';
    end if;
  else
    insert into public.milk_sales (
      id, dairy_id, device_id, receipt_number, sold_at, sale_date, milk_type,
      quantity_liters, rate, total_amount, note, created_by
    ) values (
      v_id, v_dairy_id, v_device_id, v_receipt_number, v_sold_at, v_sale_date, v_milk_type,
      v_quantity, v_rate, v_total, v_note, v_user_id
    );
    insert into public.audit_logs (dairy_id, actor_id, device_id, action, entity_type, entity_id, after_state)
    values (v_dairy_id, v_user_id, v_device_id, 'MILK_SALE_CREATED', 'milk_sale', v_id, p_sale);
  end if;
  v_response := jsonb_build_object('sale_id', v_id, 'status', 'SYNCED');
  insert into public.sync_receipts (dairy_id, operation_id, payload_hash, entity_type, entity_id, response)
  values (v_dairy_id, p_operation_id, v_payload_hash, 'milk_sale', v_id, v_response);
  return v_response;
end;
$$;
revoke all on function public.sync_milk_sale(uuid, jsonb) from public, anon;
grant execute on function public.sync_milk_sale(uuid, jsonb) to authenticated;
