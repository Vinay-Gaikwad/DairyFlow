import type { SupabaseClient } from '@supabase/supabase-js';
import type { DairySession } from '@dairyflow/shared';

interface RemoteCustomer {
  id: string;
  dairy_id: string;
  customer_code: string;
  name: string;
  mobile: string | null;
  address: string | null;
  milk_type: string;
  milk_types: string[] | null;
  joining_date: string;
  active: boolean;
  version: number;
  updated_at: string;
}

interface RemoteRateChart {
  id: string;
  name: string;
  milk_type: string;
  basis: 'FAT' | 'SNF' | 'FAT_SNF';
  active: boolean;
}

interface RemoteRateVersion {
  id: string;
  dairy_id: string;
  rate_chart_id: string;
  version: number;
  effective_from: string;
  effective_until: string | null;
}

interface RemoteCollection {
  id: string; dairy_id: string; customer_id: string; device_id: string; created_by: string;
  idempotency_key: string; receipt_number: string; collection_date: string; collection_time: string;
  shift: 'MORNING' | 'EVENING'; milk_type: string; quantity_liters: string; fat: string;
  snf: string | null; clr: string | null; rate_chart_id: string; rate_chart_version_id: string;
  rate_chart_version: number; rate: string; gross_amount: string; bonus: string; reduction: string;
  loan_recovery: string; other_adjustment: string; net_amount: string; created_at: string;
  updated_at: string; voided_at: string | null;
}

interface RemoteMilkSale {
  id: string; dairy_id: string; device_id: string; receipt_number: string; sold_at: string;
  sale_date: string; milk_type: 'COW' | 'BUFFALO'; quantity_liters: string; rate: string;
  total_amount: string; note: string | null; created_by: string; created_at: string;
  voided_at: string | null;
}

async function registerDevice(client: SupabaseClient, session: DairySession): Promise<void> {
  const deviceId = await window.dairyFlow.getDeviceId();
  const { data, error } = await client.from('devices')
    .select('id, revoked_at')
    .eq('dairy_id', session.dairyId)
    .eq('id', deviceId)
    .maybeSingle();
  if (error) throw new Error('Unable to verify this device with the dairy');
  if (data?.revoked_at) throw new Error('This device has been revoked by the dairy');
  if (data) return;

  const { error: insertError } = await client.from('devices').insert({
    id: deviceId,
    dairy_id: session.dairyId,
    registered_by: session.userId,
    platform: 'WINDOWS',
    label: 'DairyFlow Windows desktop',
  });
  if (insertError) throw new Error('Unable to register this device with the dairy');
}

export async function refreshLocalReferenceData(client: SupabaseClient, session: DairySession): Promise<void> {
  await registerDevice(client, session);

  const pageSize = 500;
  const customers = [] as {
    id: string; dairyId: string; customerCode: string; name: string; mobile: string | null;
    address: string | null; milkType: string; milkTypes: string[]; joiningDate: string;
    active: boolean; version: number; updatedAt: string;
  }[];
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await client.from('customers')
      .select('id, dairy_id, customer_code, name, mobile, address, milk_type, milk_types, joining_date, active, version, updated_at')
      .eq('dairy_id', session.dairyId)
      .order('id')
      .range(from, from + pageSize - 1);
    if (error) throw new Error('Unable to download the dairy customer list');
    const rows = (data ?? []) as unknown as RemoteCustomer[];
    if (rows.length) {
      customers.push(...rows.map((row) => ({
        id: row.id,
        dairyId: row.dairy_id,
        customerCode: row.customer_code,
        name: row.name,
        mobile: row.mobile,
        address: row.address,
        milkType: row.milk_type,
        milkTypes: row.milk_types?.length ? row.milk_types : [row.milk_type],
        joiningDate: row.joining_date,
        active: row.active,
        version: row.version,
        updatedAt: row.updated_at,
      })));
    }
    if (rows.length < pageSize) break;
  }
  await window.dairyFlow.local.upsertCustomers(customers);

  const { data: chartData, error: chartError } = await client.from('rate_charts')
    .select('id, name, milk_type, basis, active')
    .eq('dairy_id', session.dairyId)
    .is('archived_at', null)
    .order('id');
  if (chartError) throw new Error('Unable to download dairy rate charts');
  const charts = (chartData ?? []) as unknown as RemoteRateChart[];
  const versions: RemoteRateVersion[] = [];
  const loans = [] as {
    id: string; dairyId: string; customerId: string; loanCode: string; principalAmount: string;
    reductionPerCollection: string; startedOn: string; dueOn: string | null;
    status: 'ACTIVE' | 'COMPLETED' | 'PAUSED' | 'CANCELLED'; createdAt: string; version: number;
  }[];
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await client.from('rate_chart_versions')
      .select('id, dairy_id, rate_chart_id, version, effective_from, effective_until')
      .eq('dairy_id', session.dairyId).order('effective_from').order('id')
      .range(from, from + pageSize - 1);
    if (error) throw new Error('Unable to download dairy rate chart versions');
    const rows = (data ?? []) as unknown as RemoteRateVersion[];
    versions.push(...rows);
    if (rows.length < pageSize) break;
  }
  const entriesByVersion = new Map<string, { fat: string | null; snf: string | null; rate: string }[]>();
  const versionIds = versions.map((version) => version.id);
  for (let from = 0; from < versionIds.length; from += pageSize) {
    const batchIds = versionIds.slice(from, from + pageSize);
    if (!batchIds.length) continue;
    for (let offset = 0; ; offset += pageSize) {
      const { data, error } = await client.from('rate_chart_entries')
        .select('rate_chart_version_id, fat, snf, rate')
        .eq('dairy_id', session.dairyId).in('rate_chart_version_id', batchIds)
        .order('rate_chart_version_id').order('id').range(offset, offset + pageSize - 1);
      if (error) throw new Error('Unable to download dairy rate chart entries');
      const rows = data ?? [];
      for (const entry of rows) {
        const list = entriesByVersion.get(entry.rate_chart_version_id) ?? [];
        list.push({ fat: entry.fat === null ? null : String(entry.fat), snf: entry.snf === null ? null : String(entry.snf), rate: String(entry.rate) });
        entriesByVersion.set(entry.rate_chart_version_id, list);
      }
      if (rows.length < pageSize) break;
    }
  }
  const chartById = new Map(charts.map((chart) => [chart.id, chart]));
  const chartVersions = versions.flatMap((version) => {
    const chart = chartById.get(version.rate_chart_id);
    if (!chart) return [];
    return [{
      id: version.id,
      dairyId: version.dairy_id,
      chartId: version.rate_chart_id,
      chartName: chart.name,
      version: version.version,
      basis: chart.basis,
      milkType: chart.milk_type,
      effectiveFrom: version.effective_from,
      effectiveUntil: version.effective_until,
      active: chart.active,
      entries: entriesByVersion.get(version.id) ?? [],
    }];
  });
  await window.dairyFlow.local.upsertRateChartVersions(chartVersions);

  for (let from = 0; ; from += pageSize) {
    const { data, error } = await client.from('loans')
      .select('id, dairy_id, customer_id, loan_code, principal_amount, reduction_per_collection, started_on, due_on, status, created_at, version')
      .eq('dairy_id', session.dairyId)
      .order('id')
      .range(from, from + pageSize - 1);
    if (error) throw new Error('Unable to download the dairy loan list');
    const rows = (data ?? []) as unknown as {
      id: string; dairy_id: string; customer_id: string; loan_code: string;
      principal_amount: string; reduction_per_collection: string; started_on: string;
      due_on: string | null; status: 'ACTIVE' | 'COMPLETED' | 'PAUSED' | 'CANCELLED'; created_at: string; version: number;
    }[];
    if (rows.length) {
      loans.push(...rows.map((row) => ({
        id: row.id,
        dairyId: row.dairy_id,
        customerId: row.customer_id,
        loanCode: row.loan_code,
        principalAmount: String(row.principal_amount),
        reductionPerCollection: String(row.reduction_per_collection),
        startedOn: row.started_on,
        dueOn: row.due_on,
        status: row.status,
        createdAt: row.created_at,
        version: row.version,
      })));
    }
    if (rows.length < pageSize) break;
  }
  await window.dairyFlow.local.upsertLoans(loans);

  const loanTransactions = [] as {
    id: string; dairyId: string; loanId: string; collectionId: string | null;
    idempotencyKey: string; kind: string; amount: string; note: string | null;
    createdBy: string; createdAt: string;
  }[];
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await client.from('loan_transactions')
      .select('id, dairy_id, loan_id, collection_id, idempotency_key, kind, amount, note, created_by, created_at')
      .eq('dairy_id', session.dairyId)
      .order('id')
      .range(from, from + pageSize - 1);
    if (error) throw new Error('Unable to download the dairy loan ledger');
    const rows = (data ?? []) as unknown as {
      id: string; dairy_id: string; loan_id: string; collection_id: string | null;
      idempotency_key: string; kind: string; amount: string; note: string | null;
      created_by: string; created_at: string;
    }[];
    if (rows.length) {
      loanTransactions.push(...rows.map((row) => ({
        id: row.id,
        dairyId: row.dairy_id,
        loanId: row.loan_id,
        collectionId: row.collection_id,
        idempotencyKey: row.idempotency_key,
        kind: row.kind,
        amount: String(row.amount),
        note: row.note,
        createdBy: row.created_by,
        createdAt: row.created_at,
      })));
    }
    if (rows.length < pageSize) break;
  }
  await window.dairyFlow.local.upsertLoanTransactions(loanTransactions);

  const collections = [] as RemoteCollection[];
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await client.from('milk_collections')
      .select('id, dairy_id, customer_id, device_id, created_by, idempotency_key, receipt_number, collection_date, collection_time, shift, milk_type, quantity_liters, fat, snf, clr, rate_chart_id, rate_chart_version_id, rate_chart_version, rate, gross_amount, bonus, reduction, loan_recovery, other_adjustment, net_amount, created_at, updated_at, voided_at')
      .eq('dairy_id', session.dairyId).order('collection_date').order('id')
      .range(from, from + pageSize - 1);
    if (error) throw new Error('Unable to download milk collection records');
    const rows = (data ?? []) as unknown as RemoteCollection[];
    collections.push(...rows);
    if (rows.length < pageSize) break;
  }
  await window.dairyFlow.local.upsertServerCollections(collections.map((row) => ({
    id: row.id, dairyId: row.dairy_id, customerId: row.customer_id, deviceId: row.device_id,
    createdBy: row.created_by, idempotencyKey: row.idempotency_key, receiptNumber: row.receipt_number,
    collectionDate: row.collection_date, collectionTime: row.collection_time, shift: row.shift,
    milkType: row.milk_type, quantityLiters: String(row.quantity_liters), fat: String(row.fat),
    snf: row.snf === null ? null : String(row.snf), clr: row.clr === null ? null : String(row.clr),
    rateChartId: row.rate_chart_id, rateChartVersionId: row.rate_chart_version_id,
    rateChartVersion: row.rate_chart_version, rate: String(row.rate), grossAmount: String(row.gross_amount),
    bonus: String(row.bonus), reduction: String(row.reduction), loanRecovery: String(row.loan_recovery),
    otherAdjustment: String(row.other_adjustment), netAmount: String(row.net_amount),
    createdAt: row.created_at, updatedAt: row.updated_at, voidedAt: row.voided_at,
  })));

  const sales = [] as RemoteMilkSale[];
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await client.from('milk_sales')
      .select('id, dairy_id, device_id, receipt_number, sold_at, sale_date, milk_type, quantity_liters, rate, total_amount, note, created_by, created_at, voided_at')
      .eq('dairy_id', session.dairyId).order('sale_date').order('id')
      .range(from, from + pageSize - 1);
    if (error) throw new Error('Unable to download milk sale records');
    const rows = (data ?? []) as unknown as RemoteMilkSale[];
    sales.push(...rows);
    if (rows.length < pageSize) break;
  }
  await window.dairyFlow.local.upsertServerMilkSales(sales.map((row) => ({
    id: row.id, dairyId: row.dairy_id, deviceId: row.device_id, receiptNumber: row.receipt_number,
    soldAt: row.sold_at, saleDate: row.sale_date, milkType: row.milk_type,
    quantityLiters: String(row.quantity_liters), rate: String(row.rate), totalAmount: String(row.total_amount),
    note: row.note, createdBy: row.created_by, createdAt: row.created_at, voidedAt: row.voided_at,
  })));
}
