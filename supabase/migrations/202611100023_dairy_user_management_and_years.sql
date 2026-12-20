drop policy if exists financial_year_owner_write on public.dairy_financial_years;
create policy financial_year_owner_write on public.dairy_financial_years for all to authenticated
  using ((select private.has_dairy_access(dairy_id, array['OWNER', 'MANAGER'])))
  with check ((select private.has_dairy_access(dairy_id, array['OWNER', 'MANAGER'])) and created_by = (select auth.uid()));

drop policy if exists login_profiles_owner_read on public.dairy_login_profiles;
create policy login_profiles_owner_read on public.dairy_login_profiles for select to authenticated
  using ((select private.has_dairy_access(dairy_id, array['OWNER', 'MANAGER'])));

drop policy if exists membership_self_read on public.dairy_users;
create policy membership_self_read on public.dairy_users for select to authenticated
  using (user_id = (select auth.uid()) or (select private.has_dairy_access(dairy_id, array['OWNER', 'MANAGER'])));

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
  where user_id = auth.uid() and role in ('OWNER', 'MANAGER') and active
  limit 1;
  if v_dairy_id is null then raise exception 'Only an active dairy administrator can create a financial year'; end if;
  if p_label is null or length(trim(p_label)) not between 3 and 40 or p_start_date is null or p_end_date is null or p_end_date < p_start_date then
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
  where user_id = auth.uid() and role in ('OWNER', 'MANAGER') and active
  limit 1;
  if v_dairy_id is null or not exists (
    select 1 from public.dairy_financial_years where id = p_year_id and dairy_id = v_dairy_id
  ) then
    raise exception 'Only a dairy administrator can activate this financial year';
  end if;
  update public.dairy_financial_years set is_active = false where dairy_id = v_dairy_id and is_active;
  update public.dairy_financial_years set is_active = true where id = p_year_id and dairy_id = v_dairy_id;
end;
$$;

revoke all on function public.create_dairy_financial_year(text, date, date) from public, anon;
revoke all on function public.activate_dairy_financial_year(uuid) from public, anon;
grant execute on function public.create_dairy_financial_year(text, date, date) to authenticated;
grant execute on function public.activate_dairy_financial_year(uuid) to authenticated;
