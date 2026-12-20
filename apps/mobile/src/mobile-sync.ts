import type { SupabaseClient } from '@supabase/supabase-js';
import type { DairySession } from '@dairyflow/shared';
import { processOutbox, type OutboxOperation, type SyncTransport } from '@dairyflow/sync-engine';
import { getMobileDeviceId, getMobileStore } from './mobile-store';

async function registerDevice(client: SupabaseClient, session: DairySession): Promise<void> {
  const deviceId = await getMobileDeviceId();
  const { data, error } = await client.from('devices').select('id, revoked_at')
    .eq('dairy_id', session.dairyId).eq('id', deviceId).maybeSingle();
  if (error) throw new Error('Unable to verify this phone with the dairy.');
  if (data?.revoked_at) throw new Error('This phone has been revoked by the dairy.');
  if (data) return;
  const { error: insertError } = await client.from('devices').insert({
    id: deviceId,
    dairy_id: session.dairyId,
    registered_by: session.userId,
    platform: 'ANDROID',
    label: 'DairyFlow Android mobile',
  });
  if (insertError) throw new Error('Unable to register this phone with the dairy.');
}

export async function refreshMobileRateCharts(client: SupabaseClient, session: DairySession): Promise<void> {
  const store = getMobileStore();
  const pageSize = 500;
  const { data: chartRows, error: chartError } = await client.from('rate_charts')
    .select('id, name, milk_type, basis, active').eq('dairy_id', session.dairyId)
    .is('archived_at', null).order('id');
  if (chartError) throw new Error('Unable to download rate charts.');
  const chartById = new Map((chartRows ?? []).map((chart) => [chart.id, chart]));
  const versionRows = [] as {
    id: string; dairy_id: string; rate_chart_id: string; version: number;
    effective_from: string; effective_until: string | null;
  }[];
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await client.from('rate_chart_versions')
      .select('id, dairy_id, rate_chart_id, version, effective_from, effective_until')
      .eq('dairy_id', session.dairyId).order('effective_from').order('id')
      .range(from, from + pageSize - 1);
    if (error) throw new Error('Unable to download rate chart versions.');
    const rows = data ?? [];
    versionRows.push(...rows);
    if (rows.length < pageSize) break;
  }
  const entriesByVersion = new Map<string, { fat: string | null; snf: string | null; rate: string }[]>();
  const versionIds = versionRows.map((version) => version.id);
  for (let from = 0; from < versionIds.length; from += pageSize) {
    const batchIds = versionIds.slice(from, from + pageSize);
    for (let offset = 0; ; offset += pageSize) {
      const { data, error } = await client.from('rate_chart_entries')
        .select('rate_chart_version_id, fat, snf, rate')
        .eq('dairy_id', session.dairyId).in('rate_chart_version_id', batchIds)
        .order('rate_chart_version_id').order('id').range(offset, offset + pageSize - 1);
      if (error) throw new Error('Unable to download rate chart entries.');
      const rows = data ?? [];
      for (const entry of rows) {
        const list = entriesByVersion.get(entry.rate_chart_version_id) ?? [];
        list.push({ fat: entry.fat === null ? null : String(entry.fat), snf: entry.snf === null ? null : String(entry.snf), rate: String(entry.rate) });
        entriesByVersion.set(entry.rate_chart_version_id, list);
      }
      if (rows.length < pageSize) break;
    }
  }
  const versions = versionRows.flatMap((version) => {
    const chart = chartById.get(version.rate_chart_id);
    if (!chart) return [];
    return [{
      id: version.id, dairyId: version.dairy_id, chartId: version.rate_chart_id,
      chartName: chart.name, version: version.version, basis: chart.basis,
      milkType: chart.milk_type, effectiveFrom: version.effective_from,
      effectiveUntil: version.effective_until, active: chart.active,
      entries: entriesByVersion.get(version.id) ?? [],
    }];
  });
  store.upsertRateChartVersions(versions);
}

export async function refreshMobileReferenceData(client: SupabaseClient, session: DairySession): Promise<void> {
  const store = getMobileStore();
  await registerDevice(client, session);
  const pageSize = 500;

  for (let from = 0; ; from += pageSize) {
    const { data, error } = await client.from('customers')
      .select('id, dairy_id, customer_code, name, mobile, address, milk_type, milk_types, joining_date, active, version, updated_at')
      .eq('dairy_id', session.dairyId).order('id').range(from, from + pageSize - 1);
    if (error) throw new Error('Unable to download the customer list.');
    const rows = data ?? [];
    store.upsertCustomers(rows.map((row) => ({
      id: row.id, dairyId: row.dairy_id, customerCode: row.customer_code, name: row.name,
      mobile: row.mobile, address: row.address, milkType: row.milk_type, milkTypes: row.milk_types?.length ? row.milk_types : [row.milk_type],
      joiningDate: row.joining_date, active: row.active, version: row.version, updatedAt: row.updated_at,
    })));
    if (rows.length < pageSize) break;
  }

  await refreshMobileRateCharts(client, session);

  for (let from = 0; ; from += pageSize) {
    const { data, error } = await client.from('loans')
      .select('id, dairy_id, customer_id, loan_code, principal_amount, reduction_per_collection, started_on, due_on, status, created_at')
      .eq('dairy_id', session.dairyId).order('id').range(from, from + pageSize - 1);
    if (error) throw new Error('Unable to download the loan list.');
    const rows = data ?? [];
    store.upsertLoans(rows.map((row) => ({
      id: row.id, dairyId: row.dairy_id, customerId: row.customer_id, loanCode: row.loan_code,
      principalAmount: String(row.principal_amount), reductionPerCollection: String(row.reduction_per_collection),
      startedOn: row.started_on, dueOn: row.due_on, status: row.status, createdAt: row.created_at, version: 1,
    })));
    if (rows.length < pageSize) break;
  }

  for (let from = 0; ; from += pageSize) {
    const { data, error } = await client.from('loan_transactions')
      .select('id, dairy_id, loan_id, collection_id, idempotency_key, kind, amount, note, created_by, created_at')
      .eq('dairy_id', session.dairyId).order('id').range(from, from + pageSize - 1);
    if (error) throw new Error('Unable to download the loan ledger.');
    const rows = data ?? [];
    store.upsertLoanTransactions(rows.map((row) => ({
      id: row.id, dairyId: row.dairy_id, loanId: row.loan_id, collectionId: row.collection_id,
      idempotencyKey: row.idempotency_key, kind: row.kind, amount: String(row.amount),
      note: row.note, createdBy: row.created_by, createdAt: row.created_at,
    })));
    if (rows.length < pageSize) break;
  }
}

export async function syncMobileOutbox(client: SupabaseClient) {
  const transport: SyncTransport = {
    async send(operation: OutboxOperation) {
      if (operation.operationType !== 'CREATE') {
        return { kind: 'CONFLICT', code: 'UNSUPPORTED_OPERATION', message: 'This pending item needs support before it can sync.' };
      }
      if (operation.entityType === 'milk_sale') {
        const { data, error } = await client.rpc('sync_milk_sale', {
          p_operation_id: operation.operationId,
          p_sale: operation.payload,
        });
        if (error) {
          if (['22023', '23503', '23505', '42501'].includes(error.code ?? '')) {
            return { kind: 'CONFLICT', code: error.code ?? 'SERVER_REJECTED', message: 'This sale needs review against the dairy account.' };
          }
          return { kind: 'RETRY', code: 'SERVER_UNAVAILABLE', message: 'Sale sync will retry automatically.' };
        }
        const sale = data as { sale_id?: unknown; status?: unknown } | null;
        if (typeof sale?.sale_id !== 'string' || sale.status !== 'SYNCED') {
          return { kind: 'RETRY', code: 'INVALID_ACK', message: 'The server response was incomplete. Sale sync will retry.' };
        }
        return { kind: 'ACK', serverId: sale.sale_id };
      }
      if (operation.entityType !== 'milk_collection') {
        return { kind: 'CONFLICT', code: 'UNSUPPORTED_ENTITY', message: 'This pending item needs support before it can sync.' };
      }
      const { data, error } = await client.rpc('sync_milk_collection', {
        p_operation_id: operation.operationId,
        p_collection: operation.payload,
      });
      if (error) {
        if (['22023', '23503', '23505', '42501'].includes(error.code ?? '')) {
          return { kind: 'CONFLICT', code: error.code ?? 'SERVER_REJECTED', message: 'This entry needs review against the current dairy data.' };
        }
        return { kind: 'RETRY', code: 'SERVER_UNAVAILABLE', message: 'Sync will retry automatically.' };
      }
      const result = data as { collection_id?: unknown; status?: unknown } | null;
      if (typeof result?.collection_id !== 'string' || result.status !== 'SYNCED') {
        return { kind: 'RETRY', code: 'INVALID_ACK', message: 'The server response was incomplete. Sync will retry.' };
      }
      return { kind: 'ACK', serverId: result.collection_id };
    },
  };
  return processOutbox({ store: getMobileStore(), transport, batchSize: 50 });
}
