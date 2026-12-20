import { bytesToHex } from '@noble/hashes/utils.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { utf8ToBytes } from '@noble/hashes/utils.js';
import { calculateLoanRecovery, calculateMilkAmounts, calculateRate, sumDecimals, sumMoney } from '@dairyflow/domain';
import { generateReceiptNumber } from '@dairyflow/utils';
import { collectionDraftStorageSchema, collectionSaveCommandSchema, localCollectionInputSchema } from '@dairyflow/validation';
import type { LocalCollectionInput } from '@dairyflow/validation';
import type { RateBasis, RateChartEntry, RateChartVersion, SyncStatus, UserRole } from '@dairyflow/types';
import type { OutboxOperation, OutboxStore } from '@dairyflow/sync-engine';

export type LocalSqlValue = string | number | null | Uint8Array;

export interface LocalSqliteDriver {
  exec(sql: string): void;
  run(sql: string, params?: readonly LocalSqlValue[]): { changes: number; lastInsertRowId?: number | bigint };
  get<T>(sql: string, params?: readonly LocalSqlValue[]): T | undefined;
  all<T>(sql: string, params?: readonly LocalSqlValue[]): readonly T[];
  transaction<T>(work: () => T): T;
}

export interface LocalStoreContext {
  dairyId: string;
  userId: string;
  deviceId: string;
  role: UserRole;
}

export interface CustomerSnapshot {
  id: string;
  dairyId: string;
  customerCode: string;
  name: string;
  mobile: string | null;
  address: string | null;
  milkType: string;
  milkTypes?: readonly string[];
  joiningDate: string;
  active: boolean;
  version: number;
  updatedAt: string;
}

export interface RateChartVersionSnapshot {
  id: string;
  dairyId: string;
  chartId: string;
  chartName: string;
  version: number;
  basis: RateBasis;
  milkType: string;
  effectiveFrom: string;
  effectiveUntil: string | null;
  active: boolean;
  entries: readonly RateChartEntry[];
}

export interface LoanSnapshot {
  id: string;
  dairyId: string;
  customerId: string;
  loanCode: string;
  principalAmount: string;
  reductionPerCollection: string;
  startedOn: string;
  dueOn: string | null;
  status: string;
  createdAt: string;
  version: number;
}

export interface LoanTransactionSnapshot {
  id: string;
  dairyId: string;
  loanId: string;
  collectionId: string | null;
  idempotencyKey: string;
  kind: string;
  amount: string;
  note: string | null;
  createdBy: string;
  createdAt: string;
}

export interface CollectionSnapshot {
  id: string;
  dairyId: string;
  customerId: string;
  deviceId: string;
  createdBy: string;
  idempotencyKey: string;
  receiptNumber: string;
  collectionDate: string;
  collectionTime: string;
  shift: 'MORNING' | 'EVENING';
  milkType: string;
  quantityLiters: string;
  fat: string;
  snf: string | null;
  clr: string | null;
  rateChartId: string;
  rateChartVersionId: string;
  rateChartVersion: number;
  rate: string;
  grossAmount: string;
  bonus: string;
  reduction: string;
  loanRecovery: string;
  otherAdjustment: string;
  netAmount: string;
  createdAt: string;
  updatedAt: string;
  voidedAt: string | null;
}

export interface MilkSaleSnapshot {
  id: string;
  dairyId: string;
  deviceId: string;
  receiptNumber: string;
  soldAt: string;
  saleDate: string;
  milkType: 'COW' | 'BUFFALO';
  quantityLiters: string;
  rate: string;
  totalAmount: string;
  note: string | null;
  createdBy: string;
  createdAt: string;
  voidedAt: string | null;
}

export interface LocalLoanRecord {
  id: string;
  customerId: string;
  customerCode: string;
  customerName: string;
  mobile: string | null;
  loanCode: string;
  principalAmount: string;
  outstanding: string;
  reductionPerCollection: string;
  startedOn: string;
  dueOn: string | null;
  status: 'ACTIVE' | 'COMPLETED' | 'PAUSED' | 'CANCELLED';
  createdAt: string;
  version: number;
}

export interface LocalLoanLedgerEntry {
  id: string;
  kind: string;
  amount: string;
  note: string | null;
  createdBy: string;
  createdAt: string;
}

interface RateChartRow {
  id: string;
  rate_chart_id: string;
  chart_name: string;
  version: number;
  basis: RateBasis;
  milk_type: string;
  effective_from: string;
  effective_until: string | null;
  entries_json: string;
}

export interface LocalCustomerSearchResult {
  id: string;
  customer_code: string;
  name: string;
  mobile: string | null;
  milk_type: string;
  milk_types_json: string;
  active: number;
  version: number;
}

interface LoanRow {
  id: string;
  principal_amount: string;
  reduction_per_collection: string;
}

interface LoanLedgerRow {
  amount: string;
}

export interface SavedLocalCollection {
  id: string;
  receiptNumber: string;
  customerId: string;
  customerCode: string;
  customerName: string;
  collectionDate: string;
  collectionTime: string;
  shift: string;
  milkType: string;
  rateBasis?: RateBasis;
  quantityLiters: string;
  fat: string;
  snf: string | null;
  clr: string | null;
  rate: string;
  grossAmount: string;
  bonus: string;
  reduction: string;
  loanRecovery: string;
  otherAdjustment: string;
  netAmount: string;
  rateChartVersion: number;
  syncStatus: SyncStatus;
  voidedAt: string | null;
}

export interface LocalMilkSaleInput {
  milkType: 'COW' | 'BUFFALO';
  quantityLiters: string;
  rate: string;
  soldAt: string;
  note?: string | null;
}

export interface SavedLocalSale {
  id: string;
  receiptNumber: string;
  soldAt: string;
  saleDate: string;
  milkType: 'COW' | 'BUFFALO';
  quantityLiters: string;
  rate: string;
  totalAmount: string;
  note: string | null;
  syncStatus: SyncStatus;
  voidedAt: string | null;
}

interface MilkSaleRow {
  id: string;
  receipt_number: string;
  sold_at: string;
  sale_date: string;
  milk_type: 'COW' | 'BUFFALO';
  quantity_liters: string;
  rate: string;
  total_amount: string;
  note: string | null;
  sync_status: SyncStatus;
  voided_at: string | null;
}

export interface LocalDashboardMetrics {
  activeCustomers: number;
  totalCustomers: number;
  totalLiters: string;
  totalPayable: string;
  grossAmount: string;
  loanRecovery: string;
  averageFat: string | null;
  averageSnf: string | null;
  morningLiters: string;
  eveningLiters: string;
  cowLiters: string;
  buffaloLiters: string;
  collectionCount: number;
}

export interface LocalDashboardDay {
  collectionDate: string;
  totalLiters: string;
  totalPayable: string;
  cowLiters: string;
  buffaloLiters: string;
  morningLiters: string;
  eveningLiters: string;
  averageFat: string | null;
  averageSnf: string | null;
  collectionCount: number;
}

export interface LocalSyncIssue {
  operationId: string;
  receiptNumber: string;
  customerCode: string;
  customerName: string;
  netAmount: string;
  attemptCount: number;
  createdAt: string;
  errorCode: string | null;
  message: string | null;
}

export interface LocalSyncStatus {
  pendingCount: number;
  syncingCount: number;
  retryCount: number;
  conflictCount: number;
  syncedCount: number;
  lastSyncedAt: string | null;
  conflicts: readonly LocalSyncIssue[];
}

export interface LocalCollectionQuote {
  rate: string;
  grossAmount: string;
  netAmount: string;
  loanRecovery: string;
  suggestedLoanRecovery: string;
  rateChartId: string;
  rateChartVersionId: string;
  rateChartVersion: number;
  chartName: string;
}

const navigationPages = ['Dashboard', 'Daily collection', 'Collection records', 'Customers', 'Rate charts', 'Payments / 10-Day Bills', 'Loans', 'Reports', 'Sync status', 'Settings', 'Users / Profile', 'Printers', 'Collection', 'Records'] as const;

interface CollectionRow extends Record<string, unknown> {
  id: string;
  dairy_id: string;
  customer_id: string;
  receipt_number: string;
  collection_date: string;
  collection_time: string;
  shift: string;
  milk_type: string;
  rate_basis?: RateBasis;
  quantity_liters: string;
  fat: string;
  snf: string | null;
  clr: string | null;
  rate: string;
  gross_amount: string;
  bonus: string;
  reduction: string;
  loan_recovery: string;
  other_adjustment: string;
  net_amount: string;
  rate_chart_version: number;
  sync_status: SyncStatus;
  voided_at: string | null;
  customer_code: string;
  customer_name: string;
}

interface OutboxDatabaseRow {
  operation_id: string;
  dairy_id: string;
  device_id: string;
  entity_type: string;
  entity_id: string;
  operation_type: string;
  schema_version: number;
  payload_json: string;
  payload_hash: string;
  attempt_count: number;
  created_at: string;
}

export class LocalDairyStore implements OutboxStore {
  constructor(
    private readonly driver: LocalSqliteDriver,
    private readonly context: LocalStoreContext,
    private readonly newId: () => string,
    private readonly now: () => Date = () => new Date(),
  ) {}

  upsertCustomers(customers: readonly CustomerSnapshot[]): void {
    this.driver.transaction(() => {
      const insert = `INSERT INTO local_customers (
        id, dairy_id, customer_code, name, mobile, address, milk_type, milk_types_json, active,
        version, updated_at, sync_status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'SYNCED')
      ON CONFLICT (dairy_id, id) DO UPDATE SET
        customer_code = excluded.customer_code, name = excluded.name,
        mobile = excluded.mobile, address = excluded.address, milk_type = excluded.milk_type,
        milk_types_json = excluded.milk_types_json,
        active = excluded.active, version = excluded.version, updated_at = excluded.updated_at,
        sync_status = 'SYNCED'
      WHERE local_customers.sync_status = 'SYNCED' AND excluded.version >= local_customers.version`;
      for (const customer of customers) {
        this.assertTenant(customer.dairyId);
        this.driver.run(insert, [
          customer.id, customer.dairyId, customer.customerCode, customer.name,
          customer.mobile, customer.address, customer.milkType,
          JSON.stringify([customer.milkType]), Number(customer.active),
          customer.version, customer.updatedAt,
        ]);
      }
      const ids = customers.map((customer) => customer.id);
      if (ids.length) {
        const placeholders = ids.map(() => '?').join(', ');
        this.driver.run(
          `UPDATE local_customers SET active = 0
           WHERE dairy_id = ? AND sync_status = 'SYNCED' AND id NOT IN (${placeholders})`,
          [this.context.dairyId, ...ids],
        );
      } else {
        this.driver.run("UPDATE local_customers SET active = 0 WHERE dairy_id = ? AND sync_status = 'SYNCED'", [this.context.dairyId]);
      }
    });
  }

  upsertRateChartVersions(versions: readonly RateChartVersionSnapshot[]): void {
    this.driver.transaction(() => {
      // Each call receives a complete tenant snapshot, so removed/archived charts
      // must stop pricing new offline collections even when no replacement exists.
      this.driver.run('UPDATE local_rate_chart_versions SET active = 0 WHERE dairy_id = ?', [this.context.dairyId]);
      const insert = `INSERT INTO local_rate_chart_versions (
        id, dairy_id, rate_chart_id, chart_name, version, basis, milk_type,
        effective_from, effective_until, active, entries_json, sync_status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'SYNCED')
      ON CONFLICT (dairy_id, id) DO UPDATE SET
        rate_chart_id = excluded.rate_chart_id, chart_name = excluded.chart_name,
        version = excluded.version, basis = excluded.basis, milk_type = excluded.milk_type,
        effective_from = excluded.effective_from, effective_until = excluded.effective_until,
        active = excluded.active, entries_json = excluded.entries_json, sync_status = 'SYNCED'`;
      for (const version of versions) {
        this.assertTenant(version.dairyId);
        this.driver.run(insert, [
          version.id, version.dairyId, version.chartId, version.chartName, version.version,
          version.basis, version.milkType, version.effectiveFrom, version.effectiveUntil,
          Number(version.active), JSON.stringify(version.entries),
        ]);
      }
    });
  }

  listRateChartVersions(limit = 500): readonly RateChartVersionSnapshot[] {
    const rows = this.driver.all<{
      id: string;
      dairy_id: string;
      rate_chart_id: string;
      chart_name: string;
      version: number;
      basis: RateBasis;
      milk_type: string;
      effective_from: string;
      effective_until: string | null;
      active: number;
      entries_json: string;
    }>(
      `SELECT id, dairy_id, rate_chart_id, chart_name, version, basis, milk_type,
        effective_from, effective_until, active, entries_json
       FROM local_rate_chart_versions WHERE dairy_id = ?
       ORDER BY milk_type, chart_name, effective_from DESC, version DESC LIMIT ?`,
      [this.context.dairyId, Math.min(Math.max(limit, 1), 2000)],
    );
    return rows.map((row) => ({
      id: row.id,
      dairyId: row.dairy_id,
      chartId: row.rate_chart_id,
      chartName: row.chart_name,
      version: row.version,
      basis: row.basis,
      milkType: row.milk_type,
      effectiveFrom: row.effective_from,
      effectiveUntil: row.effective_until,
      active: Boolean(row.active),
      entries: JSON.parse(row.entries_json) as RateChartEntry[],
    }));
  }

  upsertLoans(loans: readonly LoanSnapshot[]): void {
    this.driver.transaction(() => {
      const insert = `INSERT INTO local_loans (
        id, dairy_id, customer_id, loan_code, principal_amount, reduction_per_collection,
        started_on, due_on, status, created_at, version, sync_status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'SYNCED')
      ON CONFLICT (dairy_id, id) DO UPDATE SET
        customer_id = excluded.customer_id, loan_code = excluded.loan_code,
        principal_amount = excluded.principal_amount,
        reduction_per_collection = excluded.reduction_per_collection,
        started_on = excluded.started_on, due_on = excluded.due_on,
        status = excluded.status, created_at = excluded.created_at,
        version = excluded.version, sync_status = 'SYNCED'
      WHERE local_loans.sync_status = 'SYNCED' AND excluded.version >= local_loans.version`;
      for (const loan of loans) {
        this.assertTenant(loan.dairyId);
        this.driver.run(insert, [
          loan.id, loan.dairyId, loan.customerId, loan.loanCode, loan.principalAmount,
          loan.reductionPerCollection, loan.startedOn, loan.dueOn, loan.status,
          loan.createdAt, loan.version,
        ]);
      }
      const ids = loans.map((loan) => loan.id);
      if (ids.length) {
        const placeholders = ids.map(() => '?').join(', ');
        this.driver.run(
          `UPDATE local_loans SET status = 'CANCELLED' WHERE dairy_id = ? AND sync_status = 'SYNCED' AND id NOT IN (${placeholders})`,
          [this.context.dairyId, ...ids],
        );
      } else {
        this.driver.run("UPDATE local_loans SET status = 'CANCELLED' WHERE dairy_id = ? AND sync_status = 'SYNCED'", [this.context.dairyId]);
      }
    });
  }

  upsertLoanTransactions(transactions: readonly LoanTransactionSnapshot[]): void {
    this.driver.transaction(() => {
      const insert = `INSERT INTO local_loan_transactions (
        id, dairy_id, loan_id, collection_id, idempotency_key, kind, amount, note,
        created_by, created_at, sync_status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'SYNCED')
      ON CONFLICT (dairy_id, id) DO UPDATE SET
        loan_id = excluded.loan_id, collection_id = excluded.collection_id,
        idempotency_key = excluded.idempotency_key, kind = excluded.kind,
        amount = excluded.amount, note = excluded.note, created_by = excluded.created_by,
        created_at = excluded.created_at, sync_status = 'SYNCED'
      WHERE local_loan_transactions.sync_status = 'SYNCED'`;
      for (const transaction of transactions) {
        this.assertTenant(transaction.dairyId);
        this.driver.run(insert, [
          transaction.id, transaction.dairyId, transaction.loanId, transaction.collectionId,
          transaction.idempotencyKey, transaction.kind, transaction.amount, transaction.note,
          transaction.createdBy, transaction.createdAt,
        ]);
      }
      const ids = transactions.map((transaction) => transaction.id);
      if (ids.length) {
        const placeholders = ids.map(() => '?').join(', ');
        this.driver.run(
          `DELETE FROM local_loan_transactions WHERE dairy_id = ? AND sync_status = 'SYNCED' AND id NOT IN (${placeholders})`,
          [this.context.dairyId, ...ids],
        );
      } else {
        this.driver.run("DELETE FROM local_loan_transactions WHERE dairy_id = ? AND sync_status = 'SYNCED'", [this.context.dairyId]);
      }
    });
  }

  upsertServerCollections(collections: readonly CollectionSnapshot[]): void {
    this.driver.transaction(() => {
      const insert = `INSERT INTO local_collections (
        id, dairy_id, customer_id, device_id, receipt_number, idempotency_key,
        collection_date, collection_time, shift, milk_type, quantity_liters, fat, snf, clr,
        rate_chart_id, rate_chart_version_id, rate_chart_version, rate, gross_amount, bonus,
        reduction, loan_recovery, other_adjustment, net_amount, created_by, created_at,
        updated_at, voided_at, sync_status, sync_attempts, last_sync_error, server_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'SYNCED', 0, NULL, ?)
      ON CONFLICT (dairy_id, id) DO UPDATE SET
        customer_id = excluded.customer_id, device_id = excluded.device_id,
        receipt_number = excluded.receipt_number, idempotency_key = excluded.idempotency_key,
        collection_date = excluded.collection_date, collection_time = excluded.collection_time,
        shift = excluded.shift, milk_type = excluded.milk_type, quantity_liters = excluded.quantity_liters,
        fat = excluded.fat, snf = excluded.snf, clr = excluded.clr, rate_chart_id = excluded.rate_chart_id,
        rate_chart_version_id = excluded.rate_chart_version_id, rate_chart_version = excluded.rate_chart_version,
        rate = excluded.rate, gross_amount = excluded.gross_amount, bonus = excluded.bonus,
        reduction = excluded.reduction, loan_recovery = excluded.loan_recovery,
        other_adjustment = excluded.other_adjustment, net_amount = excluded.net_amount,
        created_by = excluded.created_by, created_at = excluded.created_at,
        updated_at = excluded.updated_at, voided_at = excluded.voided_at,
        sync_status = 'SYNCED', server_id = excluded.server_id
      WHERE local_collections.sync_status = 'SYNCED'`;
      for (const collection of collections) {
        this.assertTenant(collection.dairyId);
        this.driver.run(insert, [
          collection.id, collection.dairyId, collection.customerId, collection.deviceId,
          collection.receiptNumber, collection.idempotencyKey, collection.collectionDate,
          collection.collectionTime, collection.shift, collection.milkType, collection.quantityLiters,
          collection.fat, collection.snf, collection.clr, collection.rateChartId,
          collection.rateChartVersionId, collection.rateChartVersion, collection.rate,
          collection.grossAmount, collection.bonus, collection.reduction, collection.loanRecovery,
          collection.otherAdjustment, collection.netAmount, collection.createdBy, collection.createdAt,
          collection.updatedAt, collection.voidedAt, collection.id,
        ]);
      }

      const ids = collections.map((collection) => collection.id);
      if (ids.length) {
        const placeholders = ids.map(() => '?').join(', ');
        this.driver.run(
          `DELETE FROM local_collections WHERE dairy_id = ? AND sync_status = 'SYNCED'
           AND server_id IS NOT NULL AND id NOT IN (${placeholders})`,
          [this.context.dairyId, ...ids],
        );
      } else {
        this.driver.run(
          `DELETE FROM local_collections WHERE dairy_id = ? AND sync_status = 'SYNCED' AND server_id IS NOT NULL`,
          [this.context.dairyId],
        );
      }
    });
  }

  upsertServerMilkSales(sales: readonly MilkSaleSnapshot[]): void {
    this.driver.transaction(() => {
      const insert = `INSERT INTO local_milk_sales (
        id, dairy_id, device_id, receipt_number, sold_at, sale_date, milk_type,
        quantity_liters, rate, total_amount, note, created_by, created_at, voided_at,
        sync_status, server_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'SYNCED', ?)
      ON CONFLICT (dairy_id, id) DO UPDATE SET
        device_id = excluded.device_id, receipt_number = excluded.receipt_number,
        sold_at = excluded.sold_at, sale_date = excluded.sale_date, milk_type = excluded.milk_type,
        quantity_liters = excluded.quantity_liters, rate = excluded.rate, total_amount = excluded.total_amount,
        note = excluded.note, created_by = excluded.created_by, created_at = excluded.created_at,
        voided_at = excluded.voided_at, sync_status = 'SYNCED', server_id = excluded.server_id
      WHERE local_milk_sales.sync_status = 'SYNCED'`;
      for (const sale of sales) {
        this.assertTenant(sale.dairyId);
        this.driver.run(insert, [
          sale.id, sale.dairyId, sale.deviceId, sale.receiptNumber, sale.soldAt, sale.saleDate,
          sale.milkType, sale.quantityLiters, sale.rate, sale.totalAmount, sale.note,
          sale.createdBy, sale.createdAt, sale.voidedAt, sale.id,
        ]);
      }
      const ids = sales.map((sale) => sale.id);
      if (ids.length) {
        const placeholders = ids.map(() => '?').join(', ');
        this.driver.run(
          `DELETE FROM local_milk_sales WHERE dairy_id = ? AND sync_status = 'SYNCED'
           AND server_id IS NOT NULL AND id NOT IN (${placeholders})`,
          [this.context.dairyId, ...ids],
        );
      } else {
        this.driver.run(`DELETE FROM local_milk_sales WHERE dairy_id = ? AND sync_status = 'SYNCED' AND server_id IS NOT NULL`, [this.context.dairyId]);
      }
    });
  }

  listLoans(limit = 500): readonly LocalLoanRecord[] {
    const loans = this.driver.all<Omit<LocalLoanRecord, 'outstanding'>>(
      `SELECT l.id, l.customer_id AS customerId, c.customer_code AS customerCode,
        c.name AS customerName, c.mobile, l.loan_code AS loanCode,
        l.principal_amount AS principalAmount, l.reduction_per_collection AS reductionPerCollection,
        l.started_on AS startedOn, l.due_on AS dueOn, l.status,
        l.created_at AS createdAt, l.version
       FROM local_loans AS l
       JOIN local_customers AS c ON c.dairy_id = l.dairy_id AND c.id = l.customer_id
       WHERE l.dairy_id = ?
       ORDER BY l.created_at DESC, l.loan_code
       LIMIT ?`,
      [this.context.dairyId, Math.min(Math.max(limit, 1), 2000)],
    );
    const ledger = this.driver.all<{ loan_id: string; amount: string }>(
      'SELECT loan_id, amount FROM local_loan_transactions WHERE dairy_id = ?',
      [this.context.dairyId],
    );
    const amountsByLoan = new Map<string, string[]>();
    for (const transaction of ledger) {
      const amounts = amountsByLoan.get(transaction.loan_id) ?? [];
      amounts.push(transaction.amount);
      amountsByLoan.set(transaction.loan_id, amounts);
    }
    return loans.map((loan) => ({
      ...loan,
      status: loan.status as LocalLoanRecord['status'],
      outstanding: sumMoney([loan.principalAmount, ...(amountsByLoan.get(loan.id) ?? [])]),
    }));
  }

  listLoanLedger(loanId: string, limit = 100): readonly LocalLoanLedgerEntry[] {
    const boundedLimit = Math.min(Math.max(limit, 1), 500);
    return this.driver.all<LocalLoanLedgerEntry>(
      `SELECT id, kind, amount, note, created_by AS createdBy, created_at AS createdAt
       FROM local_loan_transactions
       WHERE dairy_id = ? AND loan_id = ?
       ORDER BY created_at DESC, id DESC
       LIMIT ?`,
      [this.context.dairyId, loanId, boundedLimit],
    );
  }

  searchCustomers(query: string, limit = 50): readonly LocalCustomerSearchResult[] {
    const term = query.trim().replace(/[\\%_]/g, (value) => `\\${value}`);
    const pattern = `%${term}%`;
    return this.driver.all<LocalCustomerSearchResult>(
      `SELECT id, customer_code, name, mobile, milk_type, milk_types_json, active, version
       FROM local_customers
       WHERE dairy_id = ? AND active = 1 AND (customer_code LIKE ? ESCAPE '\\' OR lower(name) LIKE lower(?) ESCAPE '\\' OR mobile LIKE ? ESCAPE '\\')
       ORDER BY CASE WHEN customer_code = ? THEN 0 ELSE 1 END, customer_code
       LIMIT ?`,
      [this.context.dairyId, pattern, pattern, pattern, query.trim(), Math.min(Math.max(limit, 1), 100)],
    );
  }

  listCustomers(limit = 500): readonly LocalCustomerSearchResult[] {
    return this.driver.all<LocalCustomerSearchResult>(
      `SELECT id, customer_code, name, mobile, milk_type, milk_types_json, active, version
       FROM local_customers WHERE dairy_id = ? AND active = 1
       ORDER BY customer_code LIMIT ?`,
      [this.context.dairyId, Math.min(Math.max(limit, 1), 1000)],
    );
  }

  getLoanRecoverySuggestion(customerId: string): string {
    const loan = this.getActiveLoan(customerId);
    if (!loan) return '0.00';
    const balance = this.loanBalance(loan.id, loan.principal_amount);
    return calculateLoanRecovery({
      outstanding: balance,
      configuredPerCollection: loan.reduction_per_collection,
    }).recovered;
  }

  quoteCollection(rawInput: LocalCollectionInput): LocalCollectionQuote {
    const input = localCollectionInputSchema.parse(rawInput);
    this.assertTenant(input.dairyId);
    if (input.deviceId !== this.context.deviceId || input.userId !== this.context.userId || input.role !== this.context.role) {
      throw new Error('Collection context does not match this authorized session');
    }
    return this.driver.transaction(() => {
      const customer = this.driver.get<LocalCustomerSearchResult>(
        'SELECT id, customer_code, name, mobile, milk_type, milk_types_json, active, version FROM local_customers WHERE dairy_id = ? AND id = ? AND active = 1',
        [this.context.dairyId, input.customerId],
      );
      if (!customer) throw new Error('Select an active customer from this dairy');
      if (!this.customerSupportsMilkType(customer, input.milkType)) throw new Error('Milk type does not match this customer');
      const chart = this.getActiveRateChart(input.milkType, input.rateBasis);
      if (!chart) throw new Error(`No active rate chart is available for ${input.milkType} milk using ${input.rateBasis}`);
      const rate = calculateRate({
        basis: chart.basis,
        entries: JSON.parse(chart.entries_json) as RateChartEntry[],
      }, input.fat, input.snf);
      const loan = this.getActiveLoan(input.customerId);
      let loanRecovery = '0.00';
      let suggestedLoanRecovery = '0.00';
      if (loan) {
        if (input.loanRecoveryOverride !== undefined && !['OWNER', 'MANAGER'].includes(this.context.role)) {
          throw new Error('Only an owner or manager can override loan recovery');
        }
        const balance = this.loanBalance(loan.id, loan.principal_amount);
        suggestedLoanRecovery = calculateLoanRecovery({
          outstanding: balance,
          configuredPerCollection: loan.reduction_per_collection,
        }).recovered;
        loanRecovery = input.loanRecoveryOverride === undefined
          ? suggestedLoanRecovery
          : calculateLoanRecovery({
              outstanding: balance,
              configuredPerCollection: loan.reduction_per_collection,
              override: input.loanRecoveryOverride,
            }).recovered;
      } else if (input.loanRecoveryOverride !== undefined) {
        const entered = calculateLoanRecovery({ outstanding: '0', configuredPerCollection: '0', override: input.loanRecoveryOverride }).recovered;
        if (entered !== '0.00') throw new Error('This customer has no active loan to recover from');
      }
      const amounts = calculateMilkAmounts({
        quantityLiters: input.quantityLiters,
        rate,
        bonus: input.bonus,
        reduction: input.reduction,
        loanRecovery,
        otherAdjustment: input.otherAdjustment,
      });
      return {
        rate,
        grossAmount: amounts.grossAmount,
        netAmount: amounts.netAmount,
        loanRecovery,
        suggestedLoanRecovery,
        rateChartId: chart.rate_chart_id,
        rateChartVersionId: chart.id,
        rateChartVersion: chart.version,
        chartName: chart.chart_name,
      };
    });
  }

  saveCollection(rawInput: LocalCollectionInput): SavedLocalCollection {
    const input = localCollectionInputSchema.parse(rawInput);
    this.assertTenant(input.dairyId);
    if (input.deviceId !== this.context.deviceId || input.userId !== this.context.userId || input.role !== this.context.role) {
      throw new Error('Collection context does not match this authorized session');
    }

    return this.driver.transaction(() => {
      const customer = this.driver.get<LocalCustomerSearchResult>(
        `SELECT id, customer_code, name, mobile, milk_type, milk_types_json, active, version
         FROM local_customers WHERE dairy_id = ? AND id = ? AND active = 1`,
        [this.context.dairyId, input.customerId],
      );
      if (!customer) throw new Error('Select an active customer from this dairy');
      if (!this.customerSupportsMilkType(customer, input.milkType)) throw new Error('Milk type does not match this customer');

      const existingCollection = this.driver.get<{ id: string }>(
        `SELECT id FROM local_collections
         WHERE dairy_id = ? AND customer_id = ? AND collection_date = ? AND shift = ? AND milk_type = ?
           AND voided_at IS NULL LIMIT 1`,
        [this.context.dairyId, input.customerId, input.collectionDate, input.shift, input.milkType],
      );
      if (existingCollection) {
        throw new Error(`A ${input.shift === 'MORNING' ? 'morning' : 'evening'} ${input.milkType.toLowerCase()} collection already exists for this customer on this date.`);
      }

      const chart = this.getActiveRateChart(input.milkType, input.rateBasis);
      if (!chart) throw new Error(`No active rate chart is available for ${input.milkType} milk using ${input.rateBasis}`);
      const rateChart: RateChartVersion = {
        id: chart.id,
        chartId: chart.rate_chart_id,
        version: chart.version,
        basis: chart.basis,
        milkType: chart.milk_type,
        entries: JSON.parse(chart.entries_json) as RateChartEntry[],
      };
      const rate = calculateRate(rateChart, input.fat, input.snf);

      const loan = this.getActiveLoan(input.customerId);
      let loanRecovery = '0.00';
      let suggestedLoanRecovery = '0.00';
      let loanRecoveryOverridden = false;
      let loanId: string | null = null;
      if (loan) {
        loanId = loan.id;
        if (input.loanRecoveryOverride !== undefined && !['OWNER', 'MANAGER'].includes(this.context.role)) {
          throw new Error('Only an owner or manager can override loan recovery');
        }
        const balance = this.loanBalance(loan.id, loan.principal_amount);
        const suggested = calculateLoanRecovery({
          outstanding: balance,
          configuredPerCollection: loan.reduction_per_collection,
        }).recovered;
        suggestedLoanRecovery = suggested;
        const chosen = input.loanRecoveryOverride === undefined
          ? suggested
          : calculateLoanRecovery({
              outstanding: balance,
              configuredPerCollection: loan.reduction_per_collection,
              override: input.loanRecoveryOverride,
            }).recovered;
        loanRecovery = chosen;
        loanRecoveryOverridden = input.loanRecoveryOverride !== undefined && chosen !== suggested;
      } else if (input.loanRecoveryOverride !== undefined) {
        const enteredOverride = calculateLoanRecovery({
          outstanding: '0',
          configuredPerCollection: '0',
          override: input.loanRecoveryOverride,
        }).recovered;
        if (enteredOverride !== '0.00') throw new Error('This customer has no active loan to recover from');
      }

      const amounts = calculateMilkAmounts({
        quantityLiters: input.quantityLiters,
        rate,
        bonus: input.bonus,
        reduction: input.reduction,
        loanRecovery,
        otherAdjustment: input.otherAdjustment,
      });
      const now = this.now().toISOString();
      const sequenceRow = this.driver.get<{ next_value: number }>(
        `SELECT next_value FROM receipt_sequences WHERE dairy_id = ? AND device_id = ? AND collection_date = ?`,
        [this.context.dairyId, this.context.deviceId, input.collectionDate],
      );
      const sequence = sequenceRow?.next_value ?? 1;
      this.driver.run(
        `INSERT INTO receipt_sequences (dairy_id, device_id, collection_date, next_value)
         VALUES (?, ?, ?, ?)
         ON CONFLICT (dairy_id, device_id, collection_date) DO UPDATE SET next_value = excluded.next_value`,
        [this.context.dairyId, this.context.deviceId, input.collectionDate, sequence + 1],
      );
      const receiptNumber = generateReceiptNumber({
        date: input.collectionDate,
        deviceId: this.context.deviceId,
        sequence,
      });
      const id = this.newId();
      const idempotencyKey = this.newId();
      const operationId = this.newId();
      const command = collectionSaveCommandSchema.parse({
        id,
        idempotencyKey,
        dairyId: this.context.dairyId,
        customerId: input.customerId,
        deviceId: this.context.deviceId,
        rateChartId: chart.rate_chart_id,
        rateChartVersionId: chart.id,
        rateChartVersion: chart.version,
        collectionDate: input.collectionDate,
        collectionTime: input.collectionTime,
        shift: input.shift,
        milkType: input.milkType,
        quantityLiters: input.quantityLiters,
        fat: input.fat,
        snf: input.snf,
        clr: input.clr,
        rate,
        grossAmount: amounts.grossAmount,
        bonus: input.bonus,
        reduction: input.reduction,
        loanRecovery,
        otherAdjustment: input.otherAdjustment,
        netAmount: amounts.netAmount,
        receiptNumber,
      });
      const payload = {
        id: command.id,
        idempotency_key: command.idempotencyKey,
        dairy_id: command.dairyId,
        customer_id: command.customerId,
        device_id: command.deviceId,
        rate_chart_id: command.rateChartId,
        rate_chart_version_id: command.rateChartVersionId,
        rate_chart_version: command.rateChartVersion,
        receipt_number: command.receiptNumber,
        collection_date: command.collectionDate,
        collection_time: command.collectionTime,
        shift: command.shift,
        milk_type: command.milkType,
        quantity_liters: command.quantityLiters,
        fat: command.fat,
        snf: command.snf,
        clr: command.clr,
        rate: command.rate,
        gross_amount: command.grossAmount,
        bonus: command.bonus,
        reduction: command.reduction,
        loan_recovery: command.loanRecovery,
        other_adjustment: command.otherAdjustment,
        net_amount: command.netAmount,
        loan_recovery_overridden: loanRecoveryOverridden,
        loan_recovery_configured: suggestedLoanRecovery,
      };
      const payloadJson = JSON.stringify(payload);
      const payloadHash = bytesToHex(sha256(utf8ToBytes(payloadJson)));
      const local = command;
      this.driver.run(`INSERT INTO local_collections (
        id, dairy_id, customer_id, device_id, receipt_number, idempotency_key,
        collection_date, collection_time, shift, milk_type, quantity_liters, fat, snf, clr,
        rate_chart_id, rate_chart_version_id, rate_chart_version, rate, gross_amount,
        bonus, reduction, loan_recovery, other_adjustment, net_amount, created_by,
        created_at, updated_at, voided_at, sync_status, sync_attempts, last_sync_error, server_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 'PENDING', 0, NULL, NULL)`, [
        local.id, local.dairyId, local.customerId, local.deviceId, local.receiptNumber,
        local.idempotencyKey, local.collectionDate, local.collectionTime, local.shift,
        local.milkType, local.quantityLiters, local.fat, local.snf, local.clr, local.rateChartId,
        local.rateChartVersionId, local.rateChartVersion, local.rate, local.grossAmount,
        local.bonus, local.reduction, local.loanRecovery, local.otherAdjustment, local.netAmount,
        this.context.userId, now, now,
      ]);
      if (loanId && loanRecovery !== '0.00') {
        this.driver.run(`INSERT INTO local_loan_transactions (
          id, dairy_id, loan_id, collection_id, idempotency_key, kind, amount, note,
          created_by, created_at, sync_status
        ) VALUES (?, ?, ?, ?, ?, 'COLLECTION_RECOVERY', ?, ?, ?, ?, 'PENDING')`, [
          this.newId(), this.context.dairyId, loanId, id, idempotencyKey,
          `-${loanRecovery}`, loanRecoveryOverridden
            ? `Manager override. Configured recovery: ${suggestedLoanRecovery}; applied: ${loanRecovery}`
            : 'Recovered from milk collection',
          this.context.userId, now,
        ]);
      }
      this.driver.run(`INSERT INTO sync_outbox (
        operation_id, dairy_id, device_id, entity_type, entity_id, operation_type,
        schema_version, payload_json, payload_hash, state, attempt_count,
        next_attempt_at, created_at
      ) VALUES (?, ?, ?, 'milk_collection', ?, 'CREATE', 1, ?, ?, 'PENDING', 0, ?, ?)`, [
        operationId, this.context.dairyId, this.context.deviceId, id, payloadJson, payloadHash, now, now,
      ]);
      this.driver.run(`INSERT INTO local_audit_events (
        id, dairy_id, actor_id, device_id, action, entity_type, entity_id, details_json, created_at
      ) VALUES (?, ?, ?, ?, 'COLLECTION_CREATED', 'milk_collection', ?, ?, ?)`, [
        this.newId(), this.context.dairyId, this.context.userId, this.context.deviceId,
        id, JSON.stringify({ operationId, receiptNumber, rateChartVersion: chart.version }), now,
      ]);
      if (loanId && loanRecoveryOverridden) {
        this.driver.run(`INSERT INTO local_audit_events (
          id, dairy_id, actor_id, device_id, action, entity_type, entity_id, details_json, created_at
        ) VALUES (?, ?, ?, ?, 'LOAN_RECOVERY_OVERRIDDEN', 'milk_collection', ?, ?, ?)`, [
          this.newId(), this.context.dairyId, this.context.userId, this.context.deviceId,
          id, JSON.stringify({ loanId, recovery: loanRecovery }), now,
        ]);
      }
      this.driver.run(
        'DELETE FROM collection_drafts WHERE id = ? AND dairy_id = ? AND user_id = ?',
        [input.draftId, this.context.dairyId, this.context.userId],
      );
      return {
        id,
        receiptNumber,
        customerId: customer.id,
        customerCode: customer.customer_code,
        customerName: customer.name,
        collectionDate: command.collectionDate,
        collectionTime: command.collectionTime,
        shift: command.shift,
        milkType: command.milkType,
        rateBasis: input.rateBasis,
        quantityLiters: command.quantityLiters,
        fat: command.fat,
        snf: command.snf,
        clr: command.clr,
        rate,
        grossAmount: amounts.grossAmount,
        bonus: command.bonus,
        reduction: command.reduction,
        loanRecovery,
        otherAdjustment: command.otherAdjustment,
        netAmount: amounts.netAmount,
        rateChartVersion: chart.version,
        syncStatus: 'PENDING',
        voidedAt: null,
      };
    });
  }

  saveDraft(draftId: string, draft: unknown): void {
    const safeDraft = collectionDraftStorageSchema.parse(draft);
    const now = this.now().toISOString();
    this.driver.run(`INSERT INTO collection_drafts (id, dairy_id, user_id, draft_json, updated_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT (id) DO UPDATE SET draft_json = excluded.draft_json, updated_at = excluded.updated_at
      WHERE collection_drafts.dairy_id = excluded.dairy_id AND collection_drafts.user_id = excluded.user_id`, [
      draftId, this.context.dairyId, this.context.userId, JSON.stringify(safeDraft), now,
    ]);
  }

  saveNavigationPage(page: string): void {
    if (!(navigationPages as readonly string[]).includes(page)) throw new Error('This navigation page is not supported');
    this.driver.run(
      `INSERT INTO local_context (key, value) VALUES (?, ?)
       ON CONFLICT (key) DO UPDATE SET value = excluded.value`,
      [`navigation:${this.context.dairyId}:${this.context.userId}`, page],
    );
  }

  getNavigationPage(): string | null {
    const row = this.driver.get<{ value: string }>(
      'SELECT value FROM local_context WHERE key = ?',
      [`navigation:${this.context.dairyId}:${this.context.userId}`],
    );
    return row && (navigationPages as readonly string[]).includes(row.value) ? row.value : null;
  }

  getSyncStatus(conflictLimit = 100): LocalSyncStatus {
    const counts = this.driver.get<{
      pending_count: number;
      syncing_count: number;
      retry_count: number;
      conflict_count: number;
      synced_count: number;
      last_synced_at: string | null;
    }>(
      `SELECT
        COALESCE(SUM(CASE WHEN state = 'PENDING' THEN 1 ELSE 0 END), 0) AS pending_count,
        COALESCE(SUM(CASE WHEN state = 'SYNCING' THEN 1 ELSE 0 END), 0) AS syncing_count,
        COALESCE(SUM(CASE WHEN state = 'RETRY' THEN 1 ELSE 0 END), 0) AS retry_count,
        COALESCE(SUM(CASE WHEN state = 'CONFLICT' THEN 1 ELSE 0 END), 0) AS conflict_count,
        COALESCE(SUM(CASE WHEN state = 'SYNCED' THEN 1 ELSE 0 END), 0) AS synced_count,
        MAX(acked_at) AS last_synced_at
       FROM sync_outbox WHERE dairy_id = ?`,
      [this.context.dairyId],
    );
    const conflicts = this.driver.all<{
      operation_id: string;
      receipt_number: string;
      customer_code: string;
      customer_name: string;
      net_amount: string;
      attempt_count: number;
      created_at: string;
      last_error_code: string | null;
      last_error_message: string | null;
    }>(
      `SELECT o.operation_id, c.receipt_number, cu.customer_code, cu.name AS customer_name, c.net_amount,
        o.attempt_count, o.created_at, o.last_error_code, o.last_error_message
       FROM sync_outbox AS o
       JOIN local_collections AS c ON c.dairy_id = o.dairy_id AND c.id = o.entity_id
       JOIN local_customers AS cu ON cu.dairy_id = c.dairy_id AND cu.id = c.customer_id
       WHERE o.dairy_id = ? AND o.state = 'CONFLICT'
       ORDER BY o.created_at DESC, o.operation_id DESC LIMIT ?`,
      [this.context.dairyId, Math.min(Math.max(conflictLimit, 1), 200)],
    );
    return {
      pendingCount: counts?.pending_count ?? 0,
      syncingCount: counts?.syncing_count ?? 0,
      retryCount: counts?.retry_count ?? 0,
      conflictCount: counts?.conflict_count ?? 0,
      syncedCount: counts?.synced_count ?? 0,
      lastSyncedAt: counts?.last_synced_at ?? null,
      conflicts: conflicts.map((row) => ({
        operationId: row.operation_id,
        receiptNumber: row.receipt_number,
        customerCode: row.customer_code,
        customerName: row.customer_name,
        netAmount: row.net_amount,
        attemptCount: row.attempt_count,
        createdAt: row.created_at,
        errorCode: row.last_error_code,
        message: row.last_error_message,
      })),
    };
  }

  getDraft(draftId: string): unknown | null {
    const row = this.driver.get<{ draft_json: string }>(
      'SELECT draft_json FROM collection_drafts WHERE id = ? AND dairy_id = ? AND user_id = ?',
      [draftId, this.context.dairyId, this.context.userId],
    );
    if (!row) return null;
    try {
      return collectionDraftStorageSchema.parse(JSON.parse(row.draft_json));
    } catch {
      return null;
    }
  }

  saveMilkSale(input: LocalMilkSaleInput): SavedLocalSale {
    if (input.milkType !== 'COW' && input.milkType !== 'BUFFALO') throw new Error('Choose cow or buffalo milk');
    if (!/^\d{1,8}(?:\.\d{1,3})?$/.test(input.quantityLiters) || Number(input.quantityLiters) <= 0) {
      throw new Error('Enter a positive quantity with up to three decimal places');
    }
    if (!/^\d{1,8}(?:\.\d{1,2})?$/.test(input.rate) || Number(input.rate) <= 0) {
      throw new Error('Enter a positive rate with up to two decimal places');
    }
    const soldAtDate = new Date(input.soldAt);
    if (!Number.isFinite(soldAtDate.getTime()) || Math.abs(this.now().getTime() - soldAtDate.getTime()) > 24 * 60 * 60_000) {
      throw new Error('Sale time must be within one day of this device clock');
    }
    const note = input.note?.trim() || null;
    if (note && note.length > 120) throw new Error('Sale note is too long');
    const dateParts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
    }).formatToParts(soldAtDate).map((part) => [part.type, part.value]));
    const saleDate = `${dateParts.year}-${dateParts.month}-${dateParts.day}`;
    const totalAmount = calculateMilkAmounts({
      quantityLiters: input.quantityLiters,
      rate: input.rate,
      bonus: '0.00', reduction: '0.00', loanRecovery: '0.00', otherAdjustment: '0.00',
    }).grossAmount;
    return this.driver.transaction(() => {
      const sequenceRow = this.driver.get<{ next_value: number }>(
        'SELECT next_value FROM milk_sale_receipt_sequences WHERE dairy_id = ? AND device_id = ? AND sale_date = ?',
        [this.context.dairyId, this.context.deviceId, saleDate],
      );
      const sequence = sequenceRow?.next_value ?? 1;
      this.driver.run(`INSERT INTO milk_sale_receipt_sequences (dairy_id, device_id, sale_date, next_value)
        VALUES (?, ?, ?, ?) ON CONFLICT (dairy_id, device_id, sale_date) DO UPDATE SET next_value = excluded.next_value`,
      [this.context.dairyId, this.context.deviceId, saleDate, sequence + 1]);
      const receiptNumber = `S-${saleDate.replace(/-/g, '')}-${this.context.deviceId.replace(/-/g, '').slice(0, 8)}-${String(sequence).padStart(4, '0')}`;
      const id = this.newId();
      const operationId = this.newId();
      const now = this.now().toISOString();
      const soldAt = soldAtDate.toISOString();
      const payload = {
        id, dairy_id: this.context.dairyId, device_id: this.context.deviceId,
        receipt_number: receiptNumber, sold_at: soldAt, sale_date: saleDate,
        milk_type: input.milkType, quantity_liters: input.quantityLiters,
        rate: input.rate, total_amount: totalAmount, note,
      };
      const payloadJson = JSON.stringify(payload);
      const payloadHash = bytesToHex(sha256(utf8ToBytes(payloadJson)));
      this.driver.run(`INSERT INTO local_milk_sales (
        id, dairy_id, device_id, receipt_number, sold_at, sale_date, milk_type,
        quantity_liters, rate, total_amount, note, created_by, created_at, sync_status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING')`, [
        id, this.context.dairyId, this.context.deviceId, receiptNumber, soldAt, saleDate,
        input.milkType, input.quantityLiters, input.rate, totalAmount, note, this.context.userId, now,
      ]);
      this.driver.run(`INSERT INTO sync_outbox (
        operation_id, dairy_id, device_id, entity_type, entity_id, operation_type,
        schema_version, payload_json, payload_hash, state, attempt_count,
        next_attempt_at, created_at
      ) VALUES (?, ?, ?, 'milk_sale', ?, 'CREATE', 1, ?, ?, 'PENDING', 0, ?, ?)`, [
        operationId, this.context.dairyId, this.context.deviceId, id, payloadJson, payloadHash, now, now,
      ]);
      this.driver.run(`INSERT INTO local_audit_events (
        id, dairy_id, actor_id, device_id, action, entity_type, entity_id, details_json, created_at
      ) VALUES (?, ?, ?, ?, 'MILK_SALE_CREATED', 'milk_sale', ?, ?, ?)`, [
        this.newId(), this.context.dairyId, this.context.userId, this.context.deviceId,
        id, JSON.stringify({ operationId, receiptNumber }), now,
      ]);
      return { id, receiptNumber, soldAt, saleDate, milkType: input.milkType,
        quantityLiters: input.quantityLiters, rate: input.rate, totalAmount, note,
        syncStatus: 'PENDING' as const, voidedAt: null };
    });
  }

  listMilkSales(saleDate: string, limit = 500): readonly SavedLocalSale[] {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(saleDate)) throw new Error('Choose a valid sale date');
    const rows = this.driver.all<MilkSaleRow>(`SELECT id, receipt_number, sold_at, sale_date,
      milk_type, quantity_liters, rate, total_amount, note, sync_status, voided_at
      FROM local_milk_sales WHERE dairy_id = ? AND sale_date = ?
      ORDER BY sold_at DESC, id DESC LIMIT ?`,
    [this.context.dairyId, saleDate, Math.min(Math.max(limit, 1), 500)]);
    return rows.map((row) => ({
      id: row.id, receiptNumber: row.receipt_number, soldAt: row.sold_at,
      saleDate: row.sale_date, milkType: row.milk_type,
      quantityLiters: row.quantity_liters, rate: row.rate,
      totalAmount: row.total_amount, note: row.note,
      syncStatus: row.sync_status, voidedAt: row.voided_at,
    }));
  }

  listRecentCollections(
    limit = 100,
    offset = 0,
    filter: { customerCode?: string; collectionDate?: string; fromDate?: string; toDate?: string } = {},
  ): readonly SavedLocalCollection[] {
    const customerPattern = filter.customerCode?.trim() ? `%${filter.customerCode.trim().replace(/[\\%_]/g, (value) => `\\${value}`)}%` : null;
    const rows = this.driver.all<CollectionRow>(
      `SELECT mc.*, c.customer_code, c.name AS customer_name, COALESCE(rv.basis, 'FAT') AS rate_basis
       FROM local_collections mc
       JOIN local_customers c ON c.dairy_id = mc.dairy_id AND c.id = mc.customer_id
       LEFT JOIN local_rate_chart_versions rv ON rv.dairy_id = mc.dairy_id AND rv.id = mc.rate_chart_version_id
       WHERE mc.dairy_id = ?
         AND (? IS NULL OR mc.collection_date = ?)
         AND (? IS NULL OR c.customer_code LIKE ? ESCAPE '\\')
         AND (? IS NULL OR mc.collection_date >= ?)
         AND (? IS NULL OR mc.collection_date <= ?)
       ORDER BY mc.collection_date DESC, mc.collection_time DESC, mc.id DESC
       LIMIT ? OFFSET ?`,
      [this.context.dairyId, filter.collectionDate ?? null, filter.collectionDate ?? null,
        customerPattern, customerPattern, filter.fromDate ?? null, filter.fromDate ?? null,
        filter.toDate ?? null, filter.toDate ?? null,
        Math.min(Math.max(limit, 1), 500), Math.max(offset, 0)],
    );
    return rows.map((row) => this.toSavedCollection(row));
  }

  applyServerCollectionVoid(
    collectionId: string,
    voidedAt: string,
    reason: string,
    loanReversals: readonly LoanTransactionSnapshot[] = [],
    loanStatusUpdates: readonly { id: string; status: LoanSnapshot['status']; version: number }[] = [],
  ): boolean {
    if (!['OWNER', 'MANAGER'].includes(this.context.role)) throw new Error('Only an owner or manager can void a collection');
    const normalizedReason = reason.trim();
    const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
    if (!uuidPattern.test(collectionId) || normalizedReason.length < 3 || normalizedReason.length > 500 || !Number.isFinite(Date.parse(voidedAt))) {
      throw new Error('A valid void reason and server timestamp are required');
    }
    if (loanReversals.some((transaction) =>
      !uuidPattern.test(transaction.id) || !uuidPattern.test(transaction.loanId) || !uuidPattern.test(transaction.idempotencyKey)
      || !uuidPattern.test(transaction.createdBy) || transaction.dairyId !== this.context.dairyId
      || transaction.collectionId !== collectionId || transaction.kind !== 'REVERSAL'
      || !/^\d{1,12}(\.\d{1,2})?$/.test(transaction.amount) || Number(transaction.amount) <= 0
      || !Number.isFinite(Date.parse(transaction.createdAt))
      || (transaction.note !== null && transaction.note.length > 500))) {
      throw new Error('The server returned an invalid loan reversal for this collection');
    }
    if (loanStatusUpdates.some((loan) => !uuidPattern.test(loan.id)
      || !['ACTIVE', 'COMPLETED', 'PAUSED', 'CANCELLED'].includes(loan.status)
      || !Number.isInteger(loan.version) || loan.version < 1)) {
      throw new Error('The server returned an invalid loan status update');
    }
    return this.driver.transaction(() => {
      const result = this.driver.run(
        `UPDATE local_collections SET voided_at = ?, updated_at = ?
         WHERE dairy_id = ? AND id = ? AND sync_status = 'SYNCED' AND voided_at IS NULL`,
        [voidedAt, voidedAt, this.context.dairyId, collectionId],
      );
      if (result.changes !== 1) return false;
      for (const transaction of loanReversals) {
        this.assertTenant(transaction.dairyId);
        this.driver.run(`INSERT OR IGNORE INTO local_loan_transactions (
          id, dairy_id, loan_id, collection_id, idempotency_key, kind, amount, note, created_by, created_at, sync_status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'SYNCED')`, [
          transaction.id, transaction.dairyId, transaction.loanId, transaction.collectionId,
          transaction.idempotencyKey, transaction.kind, transaction.amount, transaction.note,
          transaction.createdBy, transaction.createdAt,
        ]);
      }
      for (const loan of loanStatusUpdates) {
        this.driver.run(`UPDATE local_loans SET status = ?, version = ?
          WHERE dairy_id = ? AND id = ? AND sync_status = 'SYNCED' AND version <= ?`, [
          loan.status, loan.version, this.context.dairyId, loan.id, loan.version,
        ]);
      }
      this.driver.run(
        `INSERT INTO local_audit_events (id, dairy_id, actor_id, device_id, action, entity_type, entity_id, details_json, created_at)
         VALUES (?, ?, ?, ?, 'COLLECTION_VOIDED', 'milk_collection', ?, ?, ?)`,
        [this.newId(), this.context.dairyId, this.context.userId, this.context.deviceId, collectionId, JSON.stringify({ reason: normalizedReason, source: 'SERVER_ACKNOWLEDGED', loanReversalCount: loanReversals.length }), voidedAt],
      );
      return true;
    });
  }

  getDashboardMetrics(startsOn: string, endsOn = startsOn): LocalDashboardMetrics {
    const collections = this.driver.all<{
      quantity_liters: string;
      net_amount: string;
      gross_amount: string;
      loan_recovery: string;
      shift: string;
      milk_type: string;
      fat: string;
      snf: string | null;
    }>(
      `SELECT quantity_liters, net_amount, gross_amount, loan_recovery, shift, milk_type, fat, snf
       FROM local_collections
       WHERE dairy_id = ? AND collection_date BETWEEN ? AND ? AND voided_at IS NULL`,
      [this.context.dairyId, startsOn, endsOn],
    );
    const customers = this.driver.get<{ active: number; total: number }>(
      `SELECT COUNT(*) AS total, COALESCE(SUM(CASE WHEN active = 1 THEN 1 ELSE 0 END), 0) AS active
       FROM local_customers WHERE dairy_id = ?`,
      [this.context.dairyId],
    );
    const liters = (predicate: (row: (typeof collections)[number]) => boolean) =>
      sumDecimals(collections.filter(predicate).map((row) => row.quantity_liters));
    return {
      activeCustomers: customers?.active ?? 0,
      totalCustomers: customers?.total ?? 0,
      totalLiters: sumDecimals(collections.map((row) => row.quantity_liters)),
      totalPayable: sumMoney(collections.map((row) => row.net_amount)),
      grossAmount: sumMoney(collections.map((row) => row.gross_amount)),
      loanRecovery: sumMoney(collections.map((row) => row.loan_recovery)),
      averageFat: collections.length ? Number(collections.reduce((sum, row) => sum + Number(row.fat), 0) / collections.length).toFixed(2) : null,
      averageSnf: collections.some((row) => row.snf !== null)
        ? Number(collections.filter((row) => row.snf !== null).reduce((sum, row) => sum + Number(row.snf), 0) / collections.filter((row) => row.snf !== null).length).toFixed(2)
        : null,
      morningLiters: liters((row) => row.shift === 'MORNING'),
      eveningLiters: liters((row) => row.shift === 'EVENING'),
      cowLiters: liters((row) => row.milk_type === 'COW'),
      buffaloLiters: liters((row) => row.milk_type === 'BUFFALO'),
      collectionCount: collections.length,
    };
  }

  getDashboardTrend(startsOn: string, endsOn: string): readonly LocalDashboardDay[] {
    const rows = this.driver.all<{
      collection_date: string;
      quantity_liters: string;
      net_amount: string;
      milk_type: string;
      shift: string;
      fat: string;
      snf: string | null;
    }>(
      `SELECT collection_date, quantity_liters, net_amount, milk_type, shift, fat, snf
       FROM local_collections
       WHERE dairy_id = ? AND collection_date BETWEEN ? AND ? AND voided_at IS NULL
       ORDER BY collection_date`,
      [this.context.dairyId, startsOn, endsOn],
    );
    const grouped = new Map<string, (typeof rows)[number][]>();
    for (const row of rows) {
      const entries = grouped.get(row.collection_date) ?? [];
      entries.push(row);
      grouped.set(row.collection_date, entries);
    }
    const liters = (entries: readonly (typeof rows)[number][], predicate: (row: (typeof rows)[number]) => boolean) =>
      sumDecimals(entries.filter(predicate).map((row) => row.quantity_liters));
    return [...grouped.entries()].map(([collectionDate, entries]) => {
      const withSnf = entries.filter((row) => row.snf !== null);
      return {
        collectionDate,
        totalLiters: sumDecimals(entries.map((row) => row.quantity_liters)),
        totalPayable: sumMoney(entries.map((row) => row.net_amount)),
        cowLiters: liters(entries, (row) => row.milk_type === 'COW'),
        buffaloLiters: liters(entries, (row) => row.milk_type === 'BUFFALO'),
        morningLiters: liters(entries, (row) => row.shift === 'MORNING'),
        eveningLiters: liters(entries, (row) => row.shift === 'EVENING'),
        averageFat: Number(entries.reduce((sum, row) => sum + Number(row.fat), 0) / entries.length).toFixed(2),
        averageSnf: withSnf.length ? Number(withSnf.reduce((sum, row) => sum + Number(row.snf), 0) / withSnf.length).toFixed(2) : null,
        collectionCount: entries.length,
      };
    });
  }

  async claimBatch(limit: number): Promise<readonly OutboxOperation[]> {
    const now = this.now().toISOString();
    return this.driver.transaction(() => {
      const rows = this.driver.all<OutboxDatabaseRow>(
        `SELECT operation_id, dairy_id, device_id, entity_type, entity_id, operation_type,
          schema_version, payload_json, payload_hash, attempt_count, created_at
         FROM sync_outbox WHERE dairy_id = ? AND state IN ('PENDING', 'RETRY') AND next_attempt_at <= ?
         ORDER BY created_at, operation_id LIMIT ?`,
        [this.context.dairyId, now, Math.min(Math.max(limit, 1), 100)],
      );
      for (const row of rows) {
        this.driver.run(
          `UPDATE sync_outbox SET state = 'SYNCING', attempt_count = attempt_count + 1
           WHERE operation_id = ? AND dairy_id = ? AND state IN ('PENDING', 'RETRY')`,
          [row.operation_id, this.context.dairyId],
        );
        this.driver.run(
          `UPDATE local_collections SET sync_status = 'SYNCING', sync_attempts = sync_attempts + 1
           WHERE id = ? AND dairy_id = ?`,
          [row.entity_id, this.context.dairyId],
        );
        if (row.entity_type === 'milk_sale') {
          this.driver.run(`UPDATE local_milk_sales SET sync_status = 'SYNCING'
            WHERE id = ? AND dairy_id = ?`, [row.entity_id, this.context.dairyId]);
        }
      }
      return rows.map((row) => ({
        operationId: row.operation_id,
        dairyId: row.dairy_id,
        deviceId: row.device_id,
        entityType: row.entity_type,
        entityId: row.entity_id,
        operationType: row.operation_type,
        schemaVersion: row.schema_version,
        payload: JSON.parse(row.payload_json) as unknown,
        payloadHash: row.payload_hash,
        attemptCount: row.attempt_count + 1,
        createdAt: row.created_at,
      }));
    });
  }

  requeueInterruptedOperations(): number {
    const now = this.now().toISOString();
    return this.driver.transaction(() => {
      const operations = this.driver.all<{ entity_id: string; entity_type: string }>(
        `SELECT entity_id, entity_type FROM sync_outbox WHERE dairy_id = ? AND state = 'SYNCING'`,
        [this.context.dairyId],
      );
      this.driver.run(
        `UPDATE sync_outbox SET state = 'RETRY', next_attempt_at = ?,
         last_error_code = 'PROCESS_INTERRUPTED', last_error_message = 'Sync will resume automatically'
         WHERE dairy_id = ? AND state = 'SYNCING'`,
        [now, this.context.dairyId],
      );
      for (const operation of operations) {
        this.driver.run(
          `UPDATE local_collections SET sync_status = 'PENDING', last_sync_error = 'Sync will resume automatically'
           WHERE id = ? AND dairy_id = ? AND sync_status = 'SYNCING'`,
          [operation.entity_id, this.context.dairyId],
        );
        if (operation.entity_type === 'milk_sale') {
          this.driver.run(`UPDATE local_milk_sales SET sync_status = 'PENDING'
            WHERE id = ? AND dairy_id = ? AND sync_status = 'SYNCING'`,
          [operation.entity_id, this.context.dairyId]);
        }
      }
      return operations.length;
    });
  }

  async markSynced(operationId: string, serverId: string): Promise<void> {
    const now = this.now().toISOString();
    this.driver.transaction(() => {
      const operation = this.driver.get<{ entity_id: string; entity_type: string }>(
        'SELECT entity_id, entity_type FROM sync_outbox WHERE operation_id = ? AND dairy_id = ?',
        [operationId, this.context.dairyId],
      );
      if (!operation) return;
      this.driver.run(
        `UPDATE sync_outbox SET state = 'SYNCED', acked_at = ?, last_error_code = NULL,
         last_error_message = NULL WHERE operation_id = ? AND dairy_id = ?`,
        [now, operationId, this.context.dairyId],
      );
      this.driver.run(
        `UPDATE local_collections SET sync_status = 'SYNCED', server_id = ?, last_sync_error = NULL
         WHERE id = ? AND dairy_id = ?`,
        [serverId, operation.entity_id, this.context.dairyId],
      );
      if (operation.entity_type === 'milk_sale') {
        this.driver.run(`UPDATE local_milk_sales SET sync_status = 'SYNCED', server_id = ?
          WHERE id = ? AND dairy_id = ?`, [serverId, operation.entity_id, this.context.dairyId]);
      }
      this.driver.run(
        `UPDATE local_loan_transactions SET sync_status = 'SYNCED'
         WHERE dairy_id = ? AND collection_id = ?`,
        [this.context.dairyId, operation.entity_id],
      );
    });
  }

  async markConflict(operationId: string, code: string, message: string): Promise<void> {
    const operation = this.driver.get<{ entity_id: string; entity_type: string }>(
      'SELECT entity_id, entity_type FROM sync_outbox WHERE operation_id = ? AND dairy_id = ?',
      [operationId, this.context.dairyId],
    );
    if (!operation) return;
    this.driver.run(
      `UPDATE sync_outbox SET state = 'CONFLICT', last_error_code = ?, last_error_message = ?
       WHERE operation_id = ? AND dairy_id = ?`,
      [code.slice(0, 64), message.slice(0, 240), operationId, this.context.dairyId],
    );
    this.driver.run(
      `UPDATE local_collections SET sync_status = 'CONFLICT', last_sync_error = ?
       WHERE id = ? AND dairy_id = ?`,
      [message.slice(0, 240), operation.entity_id, this.context.dairyId],
    );
    if (operation.entity_type === 'milk_sale') {
      this.driver.run(`UPDATE local_milk_sales SET sync_status = 'CONFLICT'
        WHERE id = ? AND dairy_id = ?`, [operation.entity_id, this.context.dairyId]);
    }
  }

  async scheduleRetry(operationId: string, code: string, message: string, retryAt: string): Promise<void> {
    const operation = this.driver.get<{ entity_id: string; entity_type: string }>(
      'SELECT entity_id, entity_type FROM sync_outbox WHERE operation_id = ? AND dairy_id = ?',
      [operationId, this.context.dairyId],
    );
    if (!operation) return;
    this.driver.run(
      `UPDATE sync_outbox SET state = 'RETRY', next_attempt_at = ?, last_error_code = ?, last_error_message = ?
       WHERE operation_id = ? AND dairy_id = ?`,
      [retryAt, code.slice(0, 64), message.slice(0, 240), operationId, this.context.dairyId],
    );
    this.driver.run(
      `UPDATE local_collections SET sync_status = 'PENDING', last_sync_error = ?
       WHERE id = ? AND dairy_id = ?`,
      [message.slice(0, 240), operation.entity_id, this.context.dairyId],
    );
    if (operation.entity_type === 'milk_sale') {
      this.driver.run(`UPDATE local_milk_sales SET sync_status = 'PENDING'
        WHERE id = ? AND dairy_id = ?`, [operation.entity_id, this.context.dairyId]);
    }
  }

  private getActiveRateChart(milkType: string, basis: RateBasis): RateChartRow | undefined {
    return this.driver.get<RateChartRow>(
      `SELECT id, rate_chart_id, chart_name, version, basis, milk_type,
        effective_from, effective_until, entries_json
       FROM local_rate_chart_versions
       WHERE dairy_id = ? AND milk_type = ? AND basis = ? AND active = 1
         AND effective_until IS NULL
       ORDER BY version DESC, effective_from DESC, id DESC
       LIMIT 1`,
      [this.context.dairyId, milkType, basis],
    );
  }

  private getActiveLoan(customerId: string): LoanRow | undefined {
    return this.driver.get<LoanRow>(
      `SELECT id, principal_amount, reduction_per_collection FROM local_loans
       WHERE dairy_id = ? AND customer_id = ? AND status = 'ACTIVE'
       ORDER BY created_at DESC LIMIT 1`,
      [this.context.dairyId, customerId],
    );
  }

  private customerSupportsMilkType(customer: LocalCustomerSearchResult, milkType: string): boolean {
    // milk_type is canonical. Older caches can contain both types in milk_types_json;
    // those grants must not enable a second animal after the single-type change.
    return customer.milk_type === milkType;
  }

  private loanBalance(loanId: string, principal: string): string {
    const transactions = this.driver.all<LoanLedgerRow>(
      `SELECT amount FROM local_loan_transactions WHERE dairy_id = ? AND loan_id = ?`,
      [this.context.dairyId, loanId],
    );
    return sumMoney([principal, ...transactions.map((transaction) => transaction.amount)]);
  }

  private assertTenant(dairyId: string): void {
    if (dairyId !== this.context.dairyId) throw new Error('Local data belongs to a different dairy');
  }

  private toSavedCollection(row: CollectionRow): SavedLocalCollection {
    return {
      id: row.id,
      receiptNumber: row.receipt_number,
      customerId: row.customer_id,
      customerCode: row.customer_code,
      customerName: row.customer_name,
      collectionDate: row.collection_date,
      collectionTime: row.collection_time,
      shift: row.shift,
      milkType: row.milk_type,
      rateBasis: row.rate_basis ?? 'FAT',
      quantityLiters: row.quantity_liters,
      fat: row.fat,
      snf: row.snf,
      clr: row.clr,
      rate: row.rate,
      grossAmount: row.gross_amount,
      bonus: row.bonus,
      reduction: row.reduction,
      loanRecovery: row.loan_recovery,
      otherAdjustment: row.other_adjustment,
      netAmount: row.net_amount,
      rateChartVersion: row.rate_chart_version,
      syncStatus: row.sync_status,
      voidedAt: row.voided_at,
    };
  }
}

export function createHashForOutbox(payloadJson: string): string {
  return bytesToHex(sha256(utf8ToBytes(payloadJson)));
}
