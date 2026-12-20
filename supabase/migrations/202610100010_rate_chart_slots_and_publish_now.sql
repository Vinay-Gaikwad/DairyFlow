-- DairyFlow has exactly six rate chart slots: two milk types by three bases.
-- Preserve older versions and records, but archive duplicate unarchived chart
-- rows left by earlier releases before enforcing one chart per slot.
with ranked_slots as (
  select id,
    row_number() over (
      partition by dairy_id, milk_type, basis
      order by active desc, updated_at desc, created_at asc, id
    ) as slot_rank
  from public.rate_charts
  where archived_at is null
)
update public.rate_charts as chart
set active = false, archived_at = now(), updated_at = now()
from ranked_slots
where ranked_slots.id = chart.id and ranked_slots.slot_rank > 1;

alter table public.rate_charts
  add constraint rate_charts_supported_milk_type_check
  check (milk_type in ('COW', 'BUFFALO')) not valid;
alter table public.rate_charts
  validate constraint rate_charts_supported_milk_type_check;

drop index if exists public.one_active_rate_chart_per_milk_type_basis_idx;
create unique index one_unarchived_rate_chart_per_dairy_slot_idx
  on public.rate_charts (dairy_id, milk_type, basis)
  where archived_at is null;

-- The application starts a chart at publish time. Use database time so a
-- slightly fast or incorrectly configured desktop clock cannot reject it.
create function public.publish_rate_chart_version_now(
  p_dairy_id uuid,
  p_chart_id uuid,
  p_chart_name text,
  p_milk_type text,
  p_basis text,
  p_entries jsonb
)
returns jsonb
language sql
security invoker
set search_path = ''
as $$
  select public.publish_rate_chart_version(
    p_dairy_id,
    p_chart_id,
    p_chart_name,
    p_milk_type,
    p_basis,
    statement_timestamp() - interval '1 millisecond',
    p_entries
  );
$$;

revoke all on function public.publish_rate_chart_version_now(uuid, uuid, text, text, text, jsonb) from public, anon;
grant execute on function public.publish_rate_chart_version_now(uuid, uuid, text, text, text, jsonb) to authenticated;
