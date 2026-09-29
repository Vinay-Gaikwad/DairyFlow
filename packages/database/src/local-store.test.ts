import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import type { LocalSqliteDriver, LocalStoreContext } from './local-store.js';
import { LocalDairyStore } from './local-store.js';
import type { LocalCollectionInput } from '@dairyflow/validation';

const databases: DatabaseSync[] = [];
const dairyId = '00000000-0000-4000-8000-000000000001';
const userId = '00000000-0000-4000-8000-000000000002';
const deviceId = '00000000-0000-4000-8000-000000000003';
const customerId = '00000000-0000-4000-8000-000000000004';
const chartId = '00000000-0000-4000-8000-000000000005';
const chartVersionId = '00000000-0000-4000-8000-000000000006';
const loanId = '00000000-0000-4000-8000-000000000007';
const draftId = '00000000-0000-4000-8000-000000000008';
const generatedIds = [
  '00000000-0000-4000-8000-000000000010',
  '00000000-0000-4000-8000-000000000011',
  '00000000-0000-4000-8000-000000000012',
  '00000000-0000-4000-8000-000000000013',
  '00000000-0000-4000-8000-000000000014',
  '00000000-0000-4000-8000-000000000015',
  '00000000-0000-4000-8000-000000000016',
];

function createDatabase(): DatabaseSync {
  const database = new DatabaseSync(':memory:');
  database.exec(readFileSync(new URL('../sqlite/001_local_first.sql', import.meta.url), 'utf8'));
  database.exec(readFileSync(new URL('../sqlite/002_operational.sql', import.meta.url), 'utf8'));
  databases.push(database);
  return database;
}

function driverFor(database: DatabaseSync): LocalSqliteDriver {
  return {
    exec(sql) { database.exec(sql); },
    run(sql, params = []) {
      const result = database.prepare(sql).run(...params);
      return { changes: Number(result.changes), lastInsertRowId: result.lastInsertRowid };
    },
    get<T>(sql: string, params = []) { return database.prepare(sql).get(...params) as T | undefined; },
    all<T>(sql: string, params = []) { return database.prepare(sql).all(...params) as T[]; },
    transaction<T>(work: () => T) {
      database.exec('BEGIN IMMEDIATE');
      try {
        const result = work();
        database.exec('COMMIT');
        return result;
      } catch (error) {
        database.exec('ROLLBACK');
        throw error;
      }
    },
  };
}

function seedStore(role: LocalStoreContext['role'] = 'OWNER') {
  const database = createDatabase();
  const driver = driverFor(database);
  const ids = [...generatedIds];
  const context: LocalStoreContext = { dairyId, userId, deviceId, role };
  const store = new LocalDairyStore(driver, context, () => ids.shift() ?? '00000000-0000-4000-8000-000000000099', () => new Date('2026-10-01T00:15:00.000Z'));
  driver.run(`INSERT INTO local_customers (id, dairy_id, customer_code, name, mobile, milk_type, active, version, updated_at)
    VALUES (?, ?, '001', 'Anita Rao', NULL, 'COW', 1, 1, '2026-09-29T00:00:00.000Z')`, [customerId, dairyId]);
  driver.run(`INSERT INTO local_rate_chart_versions (
    id, dairy_id, rate_chart_id, chart_name, version, basis, milk_type,
    effective_from, effective_until, active, entries_json
  ) VALUES (?, ?, ?, 'Cow standard', 1, 'FAT', 'COW', '2026-01-01T00:00:00.000Z', NULL, 1, ?)` , [
    chartVersionId, dairyId, chartId, JSON.stringify([{ fat: '3.5', snf: null, rate: '32.125' }]),
  ]);
  return { database, driver, store };
}

function input(overrides: Partial<LocalCollectionInput> = {}): LocalCollectionInput {
  return {
    draftId,
    dairyId,
    deviceId,
    userId,
    role: 'OWNER' as const,
    customerId,
    collectionDate: '2026-10-01',
    collectionTime: '05:45',
    shift: 'MORNING' as const,
    milkType: 'COW',
    quantityLiters: '1.25',
    fat: '3.5',
    snf: null,
    clr: null,
    bonus: '0.00',
    reduction: '0.00',
    loanRecovery: '0.00',
    otherAdjustment: '0.00',
    ...overrides,
  };
}

afterEach(() => {
  for (const database of databases.splice(0)) database.close();
});

describe('LocalDairyStore', () => {
  it('saves a calculated collection, unique receipt and outbox operation in one local transaction', () => {
    const { database, store } = seedStore();
    const saved = store.saveCollection(input());
    expect(saved).toMatchObject({
      customerCode: '001',
      customerName: 'Anita Rao',
      rate: '32.1250',
      grossAmount: '40.16',
      netAmount: '40.16',
      syncStatus: 'PENDING',
      rateChartVersion: 1,
    });
    expect(saved.receiptNumber).toContain(deviceId);
    expect(database.prepare('SELECT COUNT(*) AS count FROM local_collections').get()).toEqual({ count: 1 });
    expect(database.prepare('SELECT COUNT(*) AS count FROM sync_outbox').get()).toEqual({ count: 1 });
    expect(database.prepare('SELECT state, payload_hash FROM sync_outbox').get()).toMatchObject({ state: 'PENDING' });
    expect(store.listRecentCollections()).toHaveLength(1);
    expect(store.getDashboardMetrics('2026-10-01')).toMatchObject({
      activeCustomers: 1,
      totalCustomers: 1,
      totalLiters: '1.25',
      totalPayable: '40.16',
      collectionCount: 1,
    });
  });

  it('caps loan recovery at the ledger balance and only allows managers to override it', () => {
    const { database, driver, store } = seedStore('OPERATOR');
    driver.run(`INSERT INTO local_loans (
      id, dairy_id, customer_id, loan_code, principal_amount, reduction_per_collection,
      started_on, status, created_at
    ) VALUES (?, ?, ?, 'L-001', '60.00', '100.00', '2026-09-01', 'ACTIVE', '2026-09-01T00:00:00.000Z')`, [loanId, dairyId, customerId]);

    const saved = store.saveCollection(input({ role: 'OPERATOR' }));
    expect(saved.loanRecovery).toBe('60.00');
    expect(saved.netAmount).toBe('-19.84');
    expect(database.prepare('SELECT amount FROM local_loan_transactions').get()).toEqual({ amount: '-60.00' });

    expect(() => store.saveCollection(input({ role: 'OPERATOR', loanRecoveryOverride: '10.00' }))).toThrow(/owner or manager/);
    expect(database.prepare('SELECT COUNT(*) AS count FROM local_collections').get()).toEqual({ count: 1 });
  });

  it('shows local loan balances from the append-only transaction ledger', () => {
    const { driver, store } = seedStore();
    driver.run(`INSERT INTO local_loans (
      id, dairy_id, customer_id, loan_code, principal_amount, reduction_per_collection,
      started_on, due_on, status, created_at, version
    ) VALUES (?, ?, ?, 'L-002', '5000.00', '100.00', '2026-09-01', NULL, 'ACTIVE', '2026-09-01T00:00:00.000Z', 1)`, [loanId, dairyId, customerId]);
    driver.run(`INSERT INTO local_loan_transactions (
      id, dairy_id, loan_id, collection_id, idempotency_key, kind, amount, note, created_by, created_at
    ) VALUES (?, ?, ?, NULL, ?, 'CREATED', '0.00', 'Loan issued', ?, '2026-09-01T00:00:00.000Z')`, [generatedIds[0]!, dairyId, loanId, generatedIds[1]!, userId]);
    driver.run(`INSERT INTO local_loan_transactions (
      id, dairy_id, loan_id, collection_id, idempotency_key, kind, amount, note, created_by, created_at
    ) VALUES (?, ?, ?, NULL, ?, 'MANUAL_PAYMENT', '-250.00', 'Cash repayment', ?, '2026-09-02T00:00:00.000Z')`, [generatedIds[2]!, dairyId, loanId, generatedIds[3]!, userId]);

    expect(store.listLoans()).toMatchObject([{
      id: loanId, customerCode: '001', customerName: 'Anita Rao', loanCode: 'L-002',
      principalAmount: '5000.00', outstanding: '4750.00', reductionPerCollection: '100.00',
    }]);
    expect(store.listLoanLedger(loanId)).toMatchObject([
      { kind: 'MANUAL_PAYMENT', amount: '-250.00', note: 'Cash repayment' },
      { kind: 'CREATED', amount: '0.00' },
    ]);
  });

  it('claims due outbox work once and records a successful server acknowledgement', async () => {
    const { database, store } = seedStore();
    store.saveCollection(input());
    const firstClaim = await store.claimBatch(20);
    const secondClaim = await store.claimBatch(20);
    expect(firstClaim).toHaveLength(1);
    expect(secondClaim).toHaveLength(0);
    await store.markSynced(firstClaim[0]!.operationId, firstClaim[0]!.entityId);
    expect(database.prepare('SELECT state, acked_at FROM sync_outbox').get()).toMatchObject({ state: 'SYNCED' });
    expect(database.prepare('SELECT sync_status, server_id FROM local_collections').get()).toMatchObject({ sync_status: 'SYNCED' });
  });

  it('returns operations interrupted by an app restart to the retry queue', async () => {
    const { database, store } = seedStore();
    store.saveCollection(input());
    await store.claimBatch(20);
    expect(store.requeueInterruptedOperations()).toBe(1);
    expect(database.prepare('SELECT state, last_error_code FROM sync_outbox').get()).toMatchObject({
      state: 'RETRY',
      last_error_code: 'PROCESS_INTERRUPTED',
    });
    expect(database.prepare('SELECT sync_status FROM local_collections').get()).toEqual({ sync_status: 'PENDING' });
  });

  it('persists only supported navigation pages per dairy user', () => {
    const { store } = seedStore();
    store.saveNavigationPage('Daily collection');
    expect(store.getNavigationPage()).toBe('Daily collection');
    expect(() => store.saveNavigationPage('arbitrary://route')).toThrow(/not supported/);
  });
});
