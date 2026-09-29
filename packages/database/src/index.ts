import type { SupabaseClient } from '@supabase/supabase-js';
import { sumDecimals, sumMoney } from '@dairyflow/domain';

export type * from './local-store.js';

export type SqlValue = string | number | null | Uint8Array;

export interface SqliteExecutor {
  exec(sql: string): Promise<void>;
  run(sql: string, params?: readonly SqlValue[]): Promise<{ changes: number; lastInsertRowId?: number }>;
  get<T>(sql: string, params?: readonly SqlValue[]): Promise<T | undefined>;
  all<T>(sql: string, params?: readonly SqlValue[]): Promise<readonly T[]>;
  transaction<T>(work: () => Promise<T>): Promise<T>;
}

export interface LocalCollectionRow {
  id: string;
  dairy_id: string;
  customer_id: string;
  receipt_number: string;
  collection_date: string;
  quantity_liters: string;
  net_amount: string;
  sync_status: string;
}

export interface OutboxRow {
  operation_id: string;
  dairy_id: string;
  device_id: string;
  entity_type: string;
  entity_id: string;
  operation_type: string;
  schema_version: number;
  payload_json: string;
  payload_hash: string;
  state: string;
  attempt_count: number;
  next_attempt_at: string;
  created_at: string;
}

export interface DashboardMetrics {
  activeCustomers: number;
  totalCustomers: number;
  totalLiters: string;
  totalPayable: string;
  morningLiters: string;
  eveningLiters: string;
  cowLiters: string;
  buffaloLiters: string;
  collectionCount: number;
}

export async function loadDashboardMetrics(
  client: SupabaseClient,
  dairyId: string,
  date: string,
): Promise<DashboardMetrics> {
  const { data, error } = await client.rpc('dashboard_metrics', {
    p_dairy_id: dairyId,
    p_collection_date: date,
  });
  if (error || !data?.[0]) throw new Error('Unable to load the dairy dashboard');
  const row = data[0];
  return {
    activeCustomers: Number(row.active_customers),
    totalCustomers: Number(row.total_customers),
    totalLiters: sumDecimals([String(row.total_liters)]),
    totalPayable: sumMoney([String(row.total_payable)]),
    morningLiters: sumDecimals([String(row.morning_liters)]),
    eveningLiters: sumDecimals([String(row.evening_liters)]),
    cowLiters: sumDecimals([String(row.cow_liters)]),
    buffaloLiters: sumDecimals([String(row.buffalo_liters)]),
    collectionCount: Number(row.collection_count),
  };
}
