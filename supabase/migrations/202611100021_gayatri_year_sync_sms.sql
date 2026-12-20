create table if not exists public.dairy_financial_years (
  id uuid primary key default gen_random_uuid(),
  dairy_id uuid not null references public.dairies(id),
  label text not null,
  start_date date not null,
  end_date date not null,
  is_active boolean not null default false,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  constraint financial_year_dates_valid check (end_date >= start_date),
  unique (dairy_id, id),
  unique (dairy_id, label)
);

create unique index if not exists dairy_financial_years_one_active
  on public.dairy_financial_years (dairy_id) where is_active;

create table if not exists public.dairy_login_profiles (
  dairy_id uuid not null references public.dairies(id),
  user_id uuid not null references auth.users(id),
  login_id text not null,
  display_name text not null,
  created_at timestamptz not null default now(),
  primary key (dairy_id, user_id),
  unique (dairy_id, login_id)
);

create or replace function private.refresh_dairy_login_profile()
returns trigger
language plpgsql
security definer
set search_path = public, auth, private, pg_temp
as $$
declare
  v_email text;
  v_phone text;
  v_metadata jsonb;
  v_login_id text;
  v_display_name text;
begin
  select email, phone, raw_user_meta_data into v_email, v_phone, v_metadata
  from auth.users where id = new.user_id;
  v_login_id := coalesce(v_metadata->>'login_id', nullif(split_part(coalesce(v_email, ''), '@', 1), ''), v_phone, new.user_id::text);
  v_display_name := coalesce(v_metadata->>'display_name', v_metadata->>'name', v_login_id);
  insert into public.dairy_login_profiles(dairy_id, user_id, login_id, display_name)
  values (new.dairy_id, new.user_id, v_login_id, v_display_name)
  on conflict (dairy_id, user_id) do update
    set login_id = excluded.login_id, display_name = excluded.display_name;
  return new;
exception when unique_violation then
  insert into public.dairy_login_profiles(dairy_id, user_id, login_id, display_name)
  values (new.dairy_id, new.user_id, left(v_login_id, 30) || '-' || left(new.user_id::text, 6), v_display_name)
  on conflict (dairy_id, user_id) do update
    set login_id = excluded.login_id, display_name = excluded.display_name;
  return new;
end;
$$;
create trigger refresh_dairy_login_profile
  after insert or update of role, active on public.dairy_users
  for each row execute function private.refresh_dairy_login_profile();

create table if not exists public.dairy_app_records (
  dairy_id uuid not null references public.dairies(id),
  financial_year_id text not null default 'global',
  record_type text not null,
  record_id text not null,
  payload jsonb not null,
  changed_by uuid not null references auth.users(id),
  updated_at timestamptz not null default now(),
  primary key (dairy_id, financial_year_id, record_type, record_id),
  constraint dairy_app_records_type check (record_type in (
    'farmer', 'collection', 'loan', 'sale', 'sale_customer', 'customer_transaction',
    'whole_dairy_partner', 'whole_dairy_sale', 'expense', 'billing_paid', 'rate_settings',
    'savings_settings', 'balance_sheet_opening'
  ))
);

create table if not exists public.dairy_sms_outbox (
  id uuid primary key default gen_random_uuid(),
  dairy_id uuid not null references public.dairies(id),
  financial_year_id text not null,
  collection_ref text not null,
  recipient_phone text not null,
  message text not null,
  status text not null default 'QUEUED' check (status in ('QUEUED', 'PROCESSING', 'SENT', 'RETRY', 'FAILED')),
  attempts integer not null default 0,
  next_attempt_at timestamptz not null default now(),
  last_error text,
  sent_at timestamptz,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (dairy_id, collection_ref)
);

create index if not exists dairy_sms_outbox_due on public.dairy_sms_outbox (dairy_id, status, next_attempt_at);

alter table public.dairy_financial_years enable row level security;
alter table public.dairy_login_profiles enable row level security;
alter table public.dairy_app_records enable row level security;
alter table public.dairy_sms_outbox enable row level security;

grant select on public.dairy_financial_years to authenticated;
grant select on public.dairy_login_profiles to authenticated;
grant select, insert, update, delete on public.dairy_app_records to authenticated;
grant select on public.dairy_sms_outbox to authenticated;

create policy financial_year_member_read on public.dairy_financial_years for select to authenticated
  using ((select private.has_dairy_access(dairy_id)));
create policy financial_year_owner_write on public.dairy_financial_years for all to authenticated
  using ((select private.has_dairy_access(dairy_id, array['OWNER'])))
  with check ((select private.has_dairy_access(dairy_id, array['OWNER'])) and created_by = (select auth.uid()));

create or replace function private.reject_overlapping_financial_year()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if exists (
    select 1 from public.dairy_financial_years y
    where y.dairy_id = new.dairy_id
      and y.id is distinct from new.id
      and daterange(y.start_date, y.end_date, '[]') && daterange(new.start_date, new.end_date, '[]')
  ) then
    raise exception 'This date range overlaps another financial year';
  end if;
  return new;
end;
$$;
create trigger reject_overlapping_financial_year
  before insert or update of dairy_id, start_date, end_date on public.dairy_financial_years
  for each row execute function private.reject_overlapping_financial_year();

create or replace function public.create_dairy_financial_year(p_label text, p_start_date date, p_end_date date)
returns public.dairy_financial_years
language plpgsql
security definer
set search_path = public, private, pg_temp
as $$
declare
  v_dairy_id uuid;
  v_year public.dairy_financial_years;
begin
  select dairy_id into v_dairy_id from public.dairy_users
  where user_id = auth.uid() and role = 'OWNER' and active
  limit 1;
  if v_dairy_id is null then raise exception 'Only an active dairy owner can create a financial year'; end if;
  if p_label is null or length(trim(p_label)) not between 3 and 40 or p_start_date is null or p_end_date < p_start_date then
    raise exception 'Enter a valid year name and date range';
  end if;
  update public.dairy_financial_years set is_active = false where dairy_id = v_dairy_id and is_active;
  insert into public.dairy_financial_years(dairy_id, label, start_date, end_date, is_active, created_by)
  values (v_dairy_id, trim(p_label), p_start_date, p_end_date, true, auth.uid())
  returning * into v_year;
  return v_year;
end;
$$;

create or replace function public.activate_dairy_financial_year(p_year_id uuid)
returns void
language plpgsql
security definer
set search_path = public, private, pg_temp
as $$
declare
  v_dairy_id uuid;
begin
  select dairy_id into v_dairy_id from public.dairy_users
  where user_id = auth.uid() and role = 'OWNER' and active
  limit 1;
  if v_dairy_id is null or not exists (select 1 from public.dairy_financial_years where id = p_year_id and dairy_id = v_dairy_id) then
    raise exception 'Only a dairy owner can activate this financial year';
  end if;
  update public.dairy_financial_years set is_active = false where dairy_id = v_dairy_id and is_active;
  update public.dairy_financial_years set is_active = true where id = p_year_id and dairy_id = v_dairy_id;
end;
$$;

revoke all on function public.create_dairy_financial_year(text, date, date) from public, anon;
revoke all on function public.activate_dairy_financial_year(uuid) from public, anon;
grant execute on function public.create_dairy_financial_year(text, date, date) to authenticated;
grant execute on function public.activate_dairy_financial_year(uuid) to authenticated;

create policy login_profiles_owner_read on public.dairy_login_profiles for select to authenticated
  using ((select private.has_dairy_access(dairy_id, array['OWNER'])));

create policy dairy_app_records_read on public.dairy_app_records for select to authenticated
  using (
    (select private.has_dairy_access(dairy_id))
    and (
      (select private.has_dairy_access(dairy_id, array['OWNER', 'MANAGER']))
      or record_type in ('farmer', 'collection', 'sale', 'sale_customer', 'customer_transaction', 'expense', 'rate_settings', 'savings_settings')
    )
  );
create policy dairy_app_records_write on public.dairy_app_records for insert to authenticated
  with check (
    changed_by = (select auth.uid())
    and (select private.has_dairy_access(dairy_id))
    and (
      (select private.has_dairy_access(dairy_id, array['OWNER', 'MANAGER']))
      or record_type in ('farmer', 'collection', 'sale', 'sale_customer', 'customer_transaction', 'expense')
    )
  );
create policy dairy_app_records_update on public.dairy_app_records for update to authenticated
  using (
    (select private.has_dairy_access(dairy_id))
    and (
      (select private.has_dairy_access(dairy_id, array['OWNER', 'MANAGER']))
      or record_type in ('farmer', 'collection', 'sale', 'sale_customer', 'customer_transaction', 'expense')
    )
  )
  with check (
    changed_by = (select auth.uid())
    and (select private.has_dairy_access(dairy_id))
    and (
      (select private.has_dairy_access(dairy_id, array['OWNER', 'MANAGER']))
      or record_type in ('farmer', 'collection', 'sale', 'sale_customer', 'customer_transaction', 'expense')
    )
  );
create policy dairy_app_records_delete on public.dairy_app_records for delete to authenticated
  using (
    (select private.has_dairy_access(dairy_id))
    and (
      (select private.has_dairy_access(dairy_id, array['OWNER', 'MANAGER']))
      or record_type in ('farmer', 'collection', 'sale', 'sale_customer', 'customer_transaction', 'expense')
    )
  );

create or replace function private.preserve_operator_farmer_balances()
returns trigger
language plpgsql
security invoker
set search_path = public, private, pg_temp
as $$
begin
  if new.record_type = 'farmer' and private.has_dairy_access(new.dairy_id, array['OPERATOR']) then
    if tg_op = 'INSERT' then
      new.payload := new.payload - 'loanBalance' - 'savingsBalance';
    else
      new.payload := jsonb_set(new.payload, '{loanBalance}', coalesce(old.payload->'loanBalance', '0'::jsonb), true);
      new.payload := jsonb_set(new.payload, '{savingsBalance}', coalesce(old.payload->'savingsBalance', '0'::jsonb), true);
    end if;
  end if;
  return new;
end;
$$;
create trigger preserve_operator_farmer_balances
  before insert or update on public.dairy_app_records
  for each row execute function private.preserve_operator_farmer_balances();

create policy dairy_sms_member_read on public.dairy_sms_outbox for select to authenticated
  using ((select private.has_dairy_access(dairy_id, array['OWNER', 'MANAGER'])));
create or replace function private.enqueue_collection_sms()
returns trigger
language plpgsql
security definer
set search_path = public, private, pg_temp
as $$
declare
  v_phone text;
  v_message text;
  v_payload jsonb;
begin
  if new.record_type <> 'collection' or coalesce((new.payload->>'smsNotify')::boolean, false) is not true then
    return new;
  end if;
  select payload into v_payload
  from public.dairy_app_records
  where dairy_id = new.dairy_id
    and financial_year_id = 'global'
    and record_type = 'farmer'
    and record_id = coalesce(new.payload->>'farmerCode', '');
  v_phone := coalesce(new.payload->>'farmerPhone', v_payload->>'phone', '');
  v_phone := regexp_replace(v_phone, '[^0-9+]', '', 'g');
  if v_phone = '' then return new; end if;
  if left(v_phone, 1) <> '+' then
    v_phone := case when length(v_phone) = 10 then '+91' || v_phone else '+' || v_phone end;
  end if;
  v_message := format(
    'नमस्कार %s, गायत्री दूध संकलन.%sदिनांक: %s | सत्र: %s%sदूध: %s | प्रमाण: %s लि.%sFAT: %s%% | SNF: %s%%%sदर: ₹%s/लि. | एकूण: ₹%s%sबचत कपात: ₹%s | कर्ज कपात: ₹%s%sनिव्वळ देय: ₹%s. धन्यवाद!',
    coalesce(new.payload->>'farmerName', 'उत्पादक'), E'\n', coalesce(new.payload->>'date', ''), coalesce(new.payload->>'shift', ''), E'\n',
    coalesce(new.payload->>'milkType', ''), coalesce(new.payload->>'liters', '0'), E'\n', coalesce(new.payload->>'fat', '0'), coalesce(new.payload->>'snf', '0'), E'\n',
    coalesce(new.payload->>'rate', '0'), coalesce(new.payload->>'gross', '0'), E'\n', coalesce(new.payload->>'savingsDed', '0'), coalesce(new.payload->>'loanDed', '0'), E'\n',
    coalesce(new.payload->>'net', '0')
  );
  insert into public.dairy_sms_outbox(dairy_id, financial_year_id, collection_ref, recipient_phone, message, created_by)
  values (new.dairy_id, new.financial_year_id, new.record_id, v_phone, v_message, new.changed_by)
  on conflict (dairy_id, collection_ref) do nothing;
  return new;
end;
$$;

create trigger enqueue_collection_sms_after_sync
  after insert on public.dairy_app_records
  for each row execute function private.enqueue_collection_sms();

create or replace function public.claim_dairy_sms(p_limit integer default 10)
returns setof public.dairy_sms_outbox
language plpgsql
security definer
set search_path = public, private, pg_temp
as $$
begin
  return query
  with due as (
    select id from public.dairy_sms_outbox
    where ((status in ('QUEUED', 'RETRY') and next_attempt_at <= now())
      or (status = 'PROCESSING' and updated_at < now() - interval '10 minutes'))
      and private.has_dairy_access(dairy_id, array['OWNER', 'MANAGER'])
    order by created_at
    for update skip locked
    limit greatest(1, least(coalesce(p_limit, 10), 50))
  )
  update public.dairy_sms_outbox q
  set status = 'PROCESSING', attempts = q.attempts + 1, last_error = null, updated_at = now()
  from due where q.id = due.id
  returning q.*;
end;
$$;

create or replace function public.complete_dairy_sms(p_id uuid, p_success boolean, p_error text default null)
returns void
language plpgsql
security definer
set search_path = public, private, pg_temp
as $$
begin
  update public.dairy_sms_outbox
  set status = case when p_success then 'SENT' when attempts >= 10 then 'FAILED' else 'RETRY' end,
      sent_at = case when p_success then now() else null end,
      next_attempt_at = case when p_success then next_attempt_at else now() + interval '5 minutes' end,
      last_error = case when p_success then null else left(coalesce(p_error, 'SMS send failed'), 500) end,
      updated_at = now()
  where id = p_id
    and status in ('PROCESSING', 'SENT')
    and private.has_dairy_access(dairy_id, array['OWNER', 'MANAGER']);
end;
$$;

revoke all on function public.claim_dairy_sms(integer) from public, anon;
revoke all on function public.complete_dairy_sms(uuid, boolean, text) from public, anon;
grant execute on function public.claim_dairy_sms(integer) to authenticated;
grant execute on function public.complete_dairy_sms(uuid, boolean, text) to authenticated;

do $$
begin
  begin
    alter publication supabase_realtime add table public.dairy_app_records;
  exception when duplicate_object or undefined_object then
    null;
  end;
  begin
    alter publication supabase_realtime add table public.dairy_sms_outbox;
  exception when duplicate_object or undefined_object then
    null;
  end;
end $$;
