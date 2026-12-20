-- Use the same transaction clock that publish_rate_chart_version validates
-- against. statement_timestamp() may be later than now() in the PostgREST
-- transaction, so subtracting only one millisecond could still look future.
create or replace function public.publish_rate_chart_version_now(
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
    transaction_timestamp() - interval '1 millisecond',
    p_entries
  );
$$;

revoke all on function public.publish_rate_chart_version_now(uuid, uuid, text, text, text, jsonb) from public, anon;
grant execute on function public.publish_rate_chart_version_now(uuid, uuid, text, text, text, jsonb) to authenticated;
