-- Update SMS branding for databases that already applied the original function.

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
