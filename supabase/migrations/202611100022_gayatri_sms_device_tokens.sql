create table if not exists public.dairy_sms_devices (
  id uuid primary key default gen_random_uuid(),
  dairy_id uuid not null references public.dairies(id),
  owner_user_id uuid not null references auth.users(id),
  device_ref uuid not null,
  token_hash text not null unique,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (dairy_id, device_ref)
);

alter table public.dairy_sms_devices enable row level security;

create or replace function private.revoke_dairy_sms_devices_on_owner_change()
returns trigger
language plpgsql
security definer
set search_path = public, private, pg_temp
as $$
begin
  if old.role = 'OWNER' and (new.role <> 'OWNER' or not new.active) then
    update public.dairy_sms_devices
    set active = false, updated_at = now()
    where dairy_id = new.dairy_id and owner_user_id = new.user_id;
  end if;
  return new;
end;
$$;

create trigger revoke_dairy_sms_devices_on_owner_change
  after update of role, active on public.dairy_users
  for each row execute function private.revoke_dairy_sms_devices_on_owner_change();

create or replace function public.register_dairy_sms_device(p_device_ref uuid, p_token text)
returns void
language plpgsql
security definer
set search_path = public, private, extensions, pg_temp
as $$
declare
  v_dairy_id uuid;
  v_token_hash text;
begin
  select dairy_id into v_dairy_id
  from public.dairy_users
  where user_id = auth.uid() and role = 'OWNER' and active
  limit 1;
  if v_dairy_id is null then raise exception 'Only an active dairy owner can register the SMS device'; end if;
  if p_device_ref is null or p_token is null or p_token !~ '^[0-9a-f]{64}$' then raise exception 'Invalid SMS device credentials'; end if;
  v_token_hash := encode(extensions.digest(p_token, 'sha256'), 'hex');
  insert into public.dairy_sms_devices(dairy_id, owner_user_id, device_ref, token_hash, active, updated_at)
  values (v_dairy_id, auth.uid(), p_device_ref, v_token_hash, true, now())
  on conflict (dairy_id, device_ref) do update
    set owner_user_id = excluded.owner_user_id,
        token_hash = excluded.token_hash,
        active = true,
        updated_at = now();
end;
$$;

create or replace function public.revoke_dairy_sms_device(p_device_ref uuid)
returns void
language plpgsql
security definer
set search_path = public, private, pg_temp
as $$
declare
  v_dairy_id uuid;
begin
  select dairy_id into v_dairy_id
  from public.dairy_users
  where user_id = auth.uid() and role = 'OWNER' and active
  limit 1;
  if v_dairy_id is null then return; end if;
  update public.dairy_sms_devices
  set active = false, updated_at = now()
  where dairy_id = v_dairy_id and device_ref = p_device_ref;
end;
$$;

create or replace function public.claim_dairy_sms_for_device(p_token text, p_limit integer default 10)
returns setof public.dairy_sms_outbox
language plpgsql
security definer
set search_path = public, private, extensions, pg_temp
as $$
declare
  v_dairy_id uuid;
begin
  if p_token is null or p_token !~ '^[0-9a-f]{64}$' then return; end if;
  select dairy_id into v_dairy_id
  from public.dairy_sms_devices
  where token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex') and active;
  if v_dairy_id is null then return; end if;
  return query
  with due as (
    select id from public.dairy_sms_outbox
    where dairy_id = v_dairy_id
      and ((status in ('QUEUED', 'RETRY') and next_attempt_at <= now())
        or (status = 'PROCESSING' and updated_at < now() - interval '10 minutes'))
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

create or replace function public.complete_dairy_sms_for_device(p_token text, p_id uuid, p_success boolean, p_error text default null)
returns void
language plpgsql
security definer
set search_path = public, private, extensions, pg_temp
as $$
declare
  v_dairy_id uuid;
begin
  if p_token is null or p_token !~ '^[0-9a-f]{64}$' then return; end if;
  select dairy_id into v_dairy_id
  from public.dairy_sms_devices
  where token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex') and active;
  if v_dairy_id is null then return; end if;
  update public.dairy_sms_outbox
  set status = case when p_success then 'SENT' else 'RETRY' end,
      sent_at = case when p_success then now() else null end,
      next_attempt_at = case when p_success then next_attempt_at else now() + interval '5 minutes' end,
      last_error = case when p_success then null else left(coalesce(p_error, 'SMS send failed'), 500) end,
      updated_at = now()
  where id = p_id and dairy_id = v_dairy_id and status in ('PROCESSING', 'SENT');
end;
$$;

revoke all on function public.register_dairy_sms_device(uuid, text) from public, anon;
revoke all on function public.revoke_dairy_sms_device(uuid) from public, anon;
revoke all on function public.claim_dairy_sms_for_device(text, integer) from public, authenticated;
revoke all on function public.complete_dairy_sms_for_device(text, uuid, boolean, text) from public, authenticated;
grant execute on function public.register_dairy_sms_device(uuid, text) to authenticated;
grant execute on function public.revoke_dairy_sms_device(uuid) to authenticated;
grant execute on function public.claim_dairy_sms_for_device(text, integer) to anon, authenticated;
grant execute on function public.complete_dairy_sms_for_device(text, uuid, boolean, text) to anon, authenticated;
