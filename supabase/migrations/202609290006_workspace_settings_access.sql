alter table public.dairies
  add column billing_mode text not null default 'TEN_DAY'
    check (billing_mode in ('TEN_DAY', 'CUSTOM'));

alter table public.dairy_users
  add column display_name text check (display_name is null or length(display_name) between 1 and 120);

create or replace function private.audit_dairy_configuration_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.audit_logs (dairy_id, actor_id, action, entity_type, entity_id, before_state, after_state)
  values (
    coalesce(new.id, old.id), (select auth.uid()),
    case when tg_op = 'INSERT' then 'DAIRY_SETTINGS_CREATED' else 'DAIRY_SETTINGS_UPDATED' end,
    'dairy', coalesce(new.id, old.id),
    case when tg_op = 'UPDATE' then to_jsonb(old) else null end,
    case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) else null end
  );
  return new;
end;
$$;
revoke all on function private.audit_dairy_configuration_change() from public, anon, authenticated;
create trigger dairies_settings_audit
after insert or update on public.dairies
for each row execute function private.audit_dairy_configuration_change();

create or replace function private.audit_dairy_membership_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.audit_logs (dairy_id, actor_id, action, entity_type, entity_id, before_state, after_state)
  values (
    coalesce(new.dairy_id, old.dairy_id), (select auth.uid()),
    case when tg_op = 'INSERT' then 'DAIRY_USER_GRANTED' else 'DAIRY_USER_UPDATED' end,
    'dairy_user', coalesce(new.user_id, old.user_id),
    case when tg_op = 'UPDATE' then to_jsonb(old) else null end,
    case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) else null end
  );
  return new;
end;
$$;
revoke all on function private.audit_dairy_membership_change() from public, anon, authenticated;
create trigger dairy_users_membership_audit
after insert or update on public.dairy_users
for each row execute function private.audit_dairy_membership_change();

create function public.get_dairy_settings(p_dairy_id uuid)
returns table (
  name text,
  dairy_code text,
  owner_name text,
  mobile text,
  address text,
  timezone text,
  footer_message text,
  billing_mode text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not private.has_dairy_access(p_dairy_id, array['OWNER']) then
    raise exception using errcode = '42501', message = 'Only the dairy owner can view dairy settings';
  end if;
  return query
  select d.name, d.dairy_code, d.owner_name, d.mobile, d.address, d.timezone, d.footer_message, d.billing_mode
  from public.dairies as d where d.id = p_dairy_id and d.active;
end;
$$;
revoke all on function public.get_dairy_settings(uuid) from public, anon;
grant execute on function public.get_dairy_settings(uuid) to authenticated;

create function public.update_dairy_settings(
  p_dairy_id uuid,
  p_name text,
  p_owner_name text,
  p_mobile text,
  p_address text,
  p_timezone text,
  p_footer_message text,
  p_billing_mode text
)
returns table (
  name text,
  dairy_code text,
  owner_name text,
  mobile text,
  address text,
  timezone text,
  footer_message text,
  billing_mode text
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.has_dairy_access(p_dairy_id, array['OWNER']) then
    raise exception using errcode = '42501', message = 'Only the dairy owner can change dairy settings';
  end if;
  if p_name is null or length(trim(p_name)) not between 1 and 120
     or length(coalesce(p_owner_name, '')) > 120
     or length(coalesce(p_mobile, '')) > 32
     or length(coalesce(p_address, '')) > 500
     or length(coalesce(p_footer_message, '')) > 120
     or p_billing_mode not in ('TEN_DAY', 'CUSTOM')
     or not exists (select 1 from pg_catalog.pg_timezone_names as tz where tz.name = p_timezone) then
    raise exception using errcode = '22023', message = 'One or more dairy settings are invalid';
  end if;
  return query
  update public.dairies as d set
    name = trim(p_name), owner_name = nullif(trim(coalesce(p_owner_name, '')), ''),
    mobile = nullif(trim(coalesce(p_mobile, '')), ''), address = nullif(trim(coalesce(p_address, '')), ''),
    timezone = p_timezone, footer_message = nullif(trim(coalesce(p_footer_message, '')), ''),
    billing_mode = p_billing_mode, updated_at = now()
  where d.id = p_dairy_id and d.active
  returning d.name, d.dairy_code, d.owner_name, d.mobile, d.address, d.timezone, d.footer_message, d.billing_mode;
end;
$$;
revoke all on function public.update_dairy_settings(uuid, text, text, text, text, text, text, text) from public, anon;
grant execute on function public.update_dairy_settings(uuid, text, text, text, text, text, text, text) to authenticated;

create function public.list_dairy_users(p_dairy_id uuid)
returns table (
  user_id uuid,
  phone text,
  display_name text,
  role text,
  active boolean,
  created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not private.has_dairy_access(p_dairy_id, array['OWNER']) then
    raise exception using errcode = '42501', message = 'Only the dairy owner can manage dairy users';
  end if;
  return query
  select du.user_id, au.phone, du.display_name, du.role, du.active, du.created_at
  from public.dairy_users as du
  join auth.users as au on au.id = du.user_id
  where du.dairy_id = p_dairy_id
  order by du.active desc, du.role, coalesce(du.display_name, au.phone, du.user_id::text);
end;
$$;
revoke all on function public.list_dairy_users(uuid) from public, anon;
grant execute on function public.list_dairy_users(uuid) to authenticated;

create function public.grant_dairy_user_access(p_dairy_id uuid, p_phone text, p_display_name text, p_role text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid;
  v_existing_role text;
  v_owner_count integer;
  v_digits text;
begin
  if not private.has_dairy_access(p_dairy_id, array['OWNER']) then
    raise exception using errcode = '42501', message = 'Only the dairy owner can grant access';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_dairy_id::text, 0));
  if p_phone is null or p_phone !~ '^\+[1-9][0-9]{7,14}$'
     or p_display_name is null or length(trim(p_display_name)) not between 1 and 120
     or p_role not in ('OWNER', 'MANAGER', 'OPERATOR') then
    raise exception using errcode = '22023', message = 'Enter a verified phone, name, and valid role';
  end if;
  v_digits := regexp_replace(p_phone, '[^0-9]', '', 'g');
  select au.id into v_user_id
  from auth.users as au
  where au.phone_confirmed_at is not null
    and regexp_replace(au.phone, '[^0-9]', '', 'g') = v_digits
  order by au.created_at desc limit 1;
  if v_user_id is null then
    raise exception using errcode = 'P0002', message = 'Ask this user to verify their phone in DairyFlow before granting access';
  end if;
  select du.role into v_existing_role from public.dairy_users as du
  where du.dairy_id = p_dairy_id and du.user_id = v_user_id for update;
  if v_existing_role = 'OWNER' and p_role <> 'OWNER' then
    select count(*) into v_owner_count from public.dairy_users as du
    where du.dairy_id = p_dairy_id and du.active and du.role = 'OWNER';
    if v_owner_count <= 1 then
      raise exception using errcode = '23514', message = 'The dairy must keep at least one active owner';
    end if;
  end if;
  insert into public.dairy_users (dairy_id, user_id, role, active, invited_by, display_name, updated_at)
  values (p_dairy_id, v_user_id, p_role, true, (select auth.uid()), trim(p_display_name), now())
  on conflict (dairy_id, user_id) do update set
    role = excluded.role, active = true, invited_by = excluded.invited_by,
    display_name = excluded.display_name, updated_at = now();
  return v_user_id;
end;
$$;
revoke all on function public.grant_dairy_user_access(uuid, text, text, text) from public, anon;
grant execute on function public.grant_dairy_user_access(uuid, text, text, text) to authenticated;

create function public.update_dairy_user_role(p_dairy_id uuid, p_user_id uuid, p_role text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_existing_role text;
  v_owner_count integer;
begin
  if not private.has_dairy_access(p_dairy_id, array['OWNER']) then
    raise exception using errcode = '42501', message = 'Only the dairy owner can change user roles';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_dairy_id::text, 0));
  if p_role not in ('OWNER', 'MANAGER', 'OPERATOR') then
    raise exception using errcode = '22023', message = 'Choose a valid dairy role';
  end if;
  select du.role into v_existing_role from public.dairy_users as du
  where du.dairy_id = p_dairy_id and du.user_id = p_user_id and du.active for update;
  if v_existing_role is null then
    raise exception using errcode = 'P0002', message = 'That dairy membership was not found';
  end if;
  if v_existing_role = 'OWNER' and p_role <> 'OWNER' then
    select count(*) into v_owner_count from public.dairy_users as du
    where du.dairy_id = p_dairy_id and du.active and du.role = 'OWNER';
    if v_owner_count <= 1 then
      raise exception using errcode = '23514', message = 'The dairy must keep at least one active owner';
    end if;
  end if;
  update public.dairy_users as du set role = p_role, updated_at = now()
  where du.dairy_id = p_dairy_id and du.user_id = p_user_id;
end;
$$;
revoke all on function public.update_dairy_user_role(uuid, uuid, text) from public, anon;
grant execute on function public.update_dairy_user_role(uuid, uuid, text) to authenticated;

create function public.set_dairy_user_active(p_dairy_id uuid, p_user_id uuid, p_active boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_existing_role text;
  v_owner_count integer;
begin
  if not private.has_dairy_access(p_dairy_id, array['OWNER']) then
    raise exception using errcode = '42501', message = 'Only the dairy owner can suspend or restore access';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_dairy_id::text, 0));
  select du.role into v_existing_role from public.dairy_users as du
  where du.dairy_id = p_dairy_id and du.user_id = p_user_id for update;
  if v_existing_role is null then
    raise exception using errcode = 'P0002', message = 'That dairy membership was not found';
  end if;
  if not p_active and v_existing_role = 'OWNER' then
    select count(*) into v_owner_count from public.dairy_users as du
    where du.dairy_id = p_dairy_id and du.active and du.role = 'OWNER';
    if v_owner_count <= 1 then
      raise exception using errcode = '23514', message = 'The dairy must keep at least one active owner';
    end if;
  end if;
  update public.dairy_users as du set active = p_active, updated_at = now()
  where du.dairy_id = p_dairy_id and du.user_id = p_user_id;
end;
$$;
revoke all on function public.set_dairy_user_active(uuid, uuid, boolean) from public, anon;
grant execute on function public.set_dairy_user_active(uuid, uuid, boolean) to authenticated;

create function public.update_my_dairy_profile(p_dairy_id uuid, p_display_name text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_display_name text := trim(coalesce(p_display_name, ''));
begin
  if length(v_display_name) not between 1 and 120 then
    raise exception using errcode = '22023', message = 'Enter a name up to 120 characters';
  end if;
  update public.dairy_users as du set display_name = v_display_name, updated_at = now()
  where du.dairy_id = p_dairy_id and du.user_id = (select auth.uid()) and du.active;
  if not found then
    raise exception using errcode = '42501', message = 'An active dairy membership is required';
  end if;
  return v_display_name;
end;
$$;
revoke all on function public.update_my_dairy_profile(uuid, text) from public, anon;
grant execute on function public.update_my_dairy_profile(uuid, text) to authenticated;

create or replace function public.generate_settlement_bills(p_dairy_id uuid, p_starts_on date, p_ends_on date)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_period_id uuid;
  v_period_day integer;
  v_expected_end date;
  v_billing_mode text;
  v_customer record;
  v_bill_id uuid;
  v_previous_balance numeric(14, 2);
  v_generated integer := 0;
begin
  if not private.has_dairy_access(p_dairy_id, array['OWNER', 'MANAGER']) then
    raise exception using errcode = '42501', message = 'Only a dairy owner or manager can generate bills';
  end if;
  if p_starts_on is null or p_ends_on is null or p_ends_on < p_starts_on then
    raise exception using errcode = '22023', message = 'Choose a valid settlement date range';
  end if;
  select d.billing_mode into v_billing_mode from public.dairies as d where d.id = p_dairy_id and d.active;
  if v_billing_mode is null then
    raise exception using errcode = 'P0002', message = 'Active dairy settings were not found';
  end if;
  if v_billing_mode = 'TEN_DAY' then
    v_period_day := extract(day from p_starts_on);
    if v_period_day = 1 or v_period_day = 11 then
      v_expected_end := p_starts_on + 9;
    elsif v_period_day = 21 then
      v_expected_end := (date_trunc('month', p_starts_on::timestamp) + interval '1 month - 1 day')::date;
    else
      raise exception using errcode = '22023', message = 'A 10-day period must start on the 1st, 11th, or 21st';
    end if;
    if p_ends_on <> v_expected_end then
      raise exception using errcode = '22023', message = 'The end date does not match the selected 10-day cycle';
    end if;
  elsif p_ends_on - p_starts_on > 365 then
    raise exception using errcode = '22023', message = 'A custom settlement range cannot exceed 366 days';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_dairy_id::text, 0));
  if exists (
    select 1 from public.billing_periods as overlap
    where overlap.dairy_id = p_dairy_id
      and overlap.starts_on <= p_ends_on and overlap.ends_on >= p_starts_on
      and (overlap.starts_on <> p_starts_on or overlap.ends_on <> p_ends_on)
  ) then
    raise exception using errcode = '23P01', message = 'This range overlaps an existing settlement period';
  end if;

  insert into public.billing_periods (dairy_id, starts_on, ends_on, created_by, config_version)
  values (p_dairy_id, p_starts_on, p_ends_on, (select auth.uid()), case when v_billing_mode = 'CUSTOM' then 2 else 1 end)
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
    select mc.customer_id, sum(mc.quantity_liters) as total_liters,
      sum(mc.gross_amount) as gross_amount, sum(mc.bonus) as bonus,
      sum(mc.reduction) as reductions, sum(mc.loan_recovery) as loan_recovery,
      sum(mc.other_adjustment) as other_adjustment, sum(mc.net_amount) as net_payable
    from public.milk_collections as mc
    where mc.dairy_id = p_dairy_id and mc.collection_date between p_starts_on and p_ends_on
      and mc.voided_at is null
    group by mc.customer_id
  loop
    select greatest(coalesce(sb.net_payable + sb.previous_balance - coalesce(sum(p.amount), 0), 0), 0)
    into v_previous_balance
    from public.settlement_bills as sb
    join public.billing_periods as bp on bp.dairy_id = sb.dairy_id and bp.id = sb.period_id
    left join public.payments as p on p.dairy_id = sb.dairy_id and p.bill_id = sb.id
    where sb.dairy_id = p_dairy_id and sb.customer_id = v_customer.customer_id
      and sb.state = 'FINALIZED' and bp.starts_on < p_starts_on
    group by sb.id, sb.net_payable, sb.previous_balance, bp.starts_on
    order by bp.starts_on desc limit 1;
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
    ) on conflict (dairy_id, period_id, customer_id) do update set
      state = 'DRAFT', total_liters = excluded.total_liters,
      gross_amount = excluded.gross_amount, bonus = excluded.bonus,
      reductions = excluded.reductions, loan_recovery = excluded.loan_recovery,
      other_adjustment = excluded.other_adjustment, net_payable = excluded.net_payable,
      previous_balance = excluded.previous_balance, version = settlement_bills.version + 1, generated_at = now()
    where settlement_bills.state in ('DRAFT', 'VOIDED')
    returning id into v_bill_id;
    if v_bill_id is null then continue; end if;
    delete from public.settlement_bill_items where dairy_id = p_dairy_id and bill_id = v_bill_id;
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
    jsonb_build_object('starts_on', p_starts_on, 'ends_on', p_ends_on, 'billing_mode', v_billing_mode, 'bill_count', v_generated));
  return v_generated;
end;
$$;
revoke all on function public.generate_settlement_bills(uuid, date, date) from public, anon;
grant execute on function public.generate_settlement_bills(uuid, date, date) to authenticated;
