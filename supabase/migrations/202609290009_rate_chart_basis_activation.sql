-- Keep one current chart for each milk type and calculation basis. A dairy can
-- therefore publish FAT, SNF and FAT + SNF tables side by side for cow milk,
-- and independently for buffalo milk.
drop index if exists public.one_active_rate_chart_per_milk_type_idx;
create unique index one_active_rate_chart_per_milk_type_basis_idx
  on public.rate_charts (dairy_id, milk_type, basis)
  where active and archived_at is null;

create or replace function public.publish_rate_chart_version(
  p_dairy_id uuid,
  p_chart_id uuid,
  p_chart_name text,
  p_milk_type text,
  p_basis text,
  p_effective_from timestamptz,
  p_entries jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_chart_id uuid := p_chart_id;
  v_version_id uuid := gen_random_uuid();
  v_version integer;
  v_previous_chart_id uuid;
  v_previous_version_id uuid;
  v_previous_effective_from timestamptz;
  v_entry jsonb;
  v_fat numeric;
  v_snf numeric;
  v_rate numeric;
  v_expected_shape boolean;
begin
  if not private.has_dairy_access(p_dairy_id, array['OWNER', 'MANAGER']) then
    raise exception using errcode = '42501', message = 'Only a dairy owner or manager can publish a rate chart';
  end if;
  if p_chart_name is null or length(trim(p_chart_name)) not between 1 and 120
     or p_milk_type is null or length(trim(p_milk_type)) not between 1 and 32
     or p_basis is null or p_basis not in ('FAT', 'SNF', 'FAT_SNF')
     or p_effective_from is null or p_effective_from > now()
     or p_entries is null or jsonb_typeof(p_entries) <> 'array' or jsonb_array_length(p_entries) < 1
     or jsonb_array_length(p_entries) > 10000 then
    raise exception using errcode = '22023', message = 'Rate chart details are incomplete or outside the allowed range';
  end if;

  -- Only the same milk type and basis replace one another. Other active bases
  -- remain published and available for collection entry.
  select rc.id into v_previous_chart_id
  from public.rate_charts as rc
  where rc.dairy_id = p_dairy_id and rc.milk_type = p_milk_type and rc.basis = p_basis
    and rc.active and rc.archived_at is null
  for update;

  if v_previous_chart_id is not null then
    select rcv.id, rcv.effective_from
    into v_previous_version_id, v_previous_effective_from
    from public.rate_chart_versions as rcv
    where rcv.dairy_id = p_dairy_id and rcv.rate_chart_id = v_previous_chart_id
      and rcv.effective_until is null
    order by rcv.effective_from desc
    limit 1
    for update;
    if v_previous_version_id is not null and p_effective_from <= v_previous_effective_from then
      raise exception using errcode = '22023', message = 'The new rate chart must start after the current active version';
    end if;
  end if;

  if v_chart_id is null then
    insert into public.rate_charts (dairy_id, name, milk_type, basis, active, created_by)
    values (p_dairy_id, trim(p_chart_name), p_milk_type, p_basis, false, (select auth.uid()))
    returning id into v_chart_id;
  else
    perform 1 from public.rate_charts as rc
    where rc.dairy_id = p_dairy_id and rc.id = v_chart_id
      and rc.archived_at is null and rc.milk_type = p_milk_type and rc.basis = p_basis
    for update;
    if not found then
      raise exception using errcode = '23503', message = 'Rate chart does not belong to this dairy or its type has changed';
    end if;
  end if;

  select coalesce(max(rcv.version), 0) + 1 into v_version
  from public.rate_chart_versions as rcv
  where rcv.dairy_id = p_dairy_id and rcv.rate_chart_id = v_chart_id;

  insert into public.rate_chart_versions (
    id, dairy_id, rate_chart_id, version, effective_from, activated_at, created_by
  ) values (
    v_version_id, p_dairy_id, v_chart_id, v_version, p_effective_from, now(), (select auth.uid())
  );

  for v_entry in select value from jsonb_array_elements(p_entries)
  loop
    if jsonb_typeof(v_entry) <> 'object'
       or coalesce(v_entry ->> 'rate', '') !~ '^([0-9]+)(\.[0-9]{1,4})?$'
       or (v_entry ->> 'rate')::numeric < 0 then
      raise exception using errcode = '22023', message = 'A rate chart entry has an invalid rate';
    end if;
    if ((v_entry ->> 'fat') is not null and (v_entry ->> 'fat') !~ '^[0-9]{1,3}(\.[0-9]{1,3})?$')
       or ((v_entry ->> 'snf') is not null and (v_entry ->> 'snf') !~ '^[0-9]{1,3}(\.[0-9]{1,3})?$') then
      raise exception using errcode = '22023', message = 'A rate chart entry has an invalid FAT or SNF value';
    end if;
    v_fat := nullif(v_entry ->> 'fat', '')::numeric;
    v_snf := nullif(v_entry ->> 'snf', '')::numeric;
    v_rate := (v_entry ->> 'rate')::numeric;
    v_expected_shape := case p_basis
      when 'FAT' then v_fat is not null and v_snf is null
      when 'SNF' then v_fat is null and v_snf is not null
      when 'FAT_SNF' then v_fat is not null and v_snf is not null
      else false
    end;
    if not v_expected_shape or v_fat < 0 or v_snf < 0 then
      raise exception using errcode = '22023', message = 'A rate chart entry does not match its FAT/SNF basis';
    end if;
    insert into public.rate_chart_entries (dairy_id, rate_chart_version_id, fat, snf, rate)
    values (p_dairy_id, v_version_id, v_fat, v_snf, v_rate);
  end loop;

  if v_previous_version_id is not null then
    update public.rate_chart_versions set effective_until = p_effective_from
    where dairy_id = p_dairy_id and id = v_previous_version_id;
    if v_previous_chart_id <> v_chart_id then
      update public.rate_charts set active = false, updated_at = now()
      where dairy_id = p_dairy_id and id = v_previous_chart_id;
    end if;
  end if;

  update public.rate_charts set active = true, updated_at = now()
  where dairy_id = p_dairy_id and id = v_chart_id;

  return jsonb_build_object('chart_id', v_chart_id, 'version_id', v_version_id, 'version', v_version);
end;
$$;

revoke all on function public.publish_rate_chart_version(uuid, uuid, text, text, text, timestamptz, jsonb) from public, anon;
grant execute on function public.publish_rate_chart_version(uuid, uuid, text, text, text, timestamptz, jsonb) to authenticated;
