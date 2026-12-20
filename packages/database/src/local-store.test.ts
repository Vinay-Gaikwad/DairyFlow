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
const snfChartId = '00000000-0000-4000-8000-000000000017';
const snfVersionId = '00000000-0000-4000-8000-000000000018';
const matrixChartId = '00000000-0000-4000-8000-000000000019';
const matrixVersionId = '00000000-0000-4000-8000-000000000020';

function createDatabase(includeLatestMigration = true): DatabaseSync {
  const database = new DatabaseSync(':memory:');
  database.exec(readFileSync(new URL('../sqlite/001_local_first.sql', import.meta.url), 'utf8'));
  database.exec(readFileSync(new URL('../sqlite/002_operational.sql', import.meta.url), 'utf8'));
  database.exec(readFileSync(new URL('../sqlite/003_operational.sql', import.meta.url), 'utf8'));
  if (includeLatestMigration) {
    database.exec(readFileSync(new URL('../sqlite/004_local_loan_transaction_collection_reference.sql', import.meta.url), 'utf8'));
  }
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

function seedStore(
  role: LocalStoreContext['role'] = 'OWNER',
  now: () => Date = () => new Date('2026-10-01T00:15:00.000Z'),
) {
  const database = createDatabase();
  const driver = driverFor(database);
  const ids = [...generatedIds];
  let generatedIdSequence = 100;
  const context: LocalStoreContext = { dairyId, userId, deviceId, role };
  const store = new LocalDairyStore(driver, context, () => {
    const next = ids.shift();
    if (next) return next;
    generatedIdSequence += 1;
    return `00000000-0000-4000-8000-${String(generatedIdSequence).padStart(12, '0')}`;
  }, now);
  driver.run(`INSERT INTO local_customers (id, dairy_id, customer_code, name, mobile, milk_type, active, version, updated_at)
    VALUES (?, ?, '001', 'Anita Rao', NULL, 'COW', 1, 1, '2026-09-29T00:00:00.000Z')`, [customerId, dairyId]);
  driver.run(`INSERT INTO local_rate_chart_versions (
    id, dairy_id, rate_chart_id, chart_name, version, basis, milk_type,
    effective_from, effective_until, active, entries_json
  ) VALUES (?, ?, ?, 'Cow standard', 1, 'FAT', 'COW', '2026-01-01T00:00:00.000Z', NULL, 1, ?)` , [
    chartVersionId, dairyId, chartId, JSON.stringify([{ fat: '3.5', snf: null, rate: '32.125' }]),
  ]);
  driver.run(`INSERT INTO local_rate_chart_versions (
    id, dairy_id, rate_chart_id, chart_name, version, basis, milk_type,
    effective_from, effective_until, active, entries_json
  ) VALUES (?, ?, ?, 'Cow SNF', 1, 'SNF', 'COW', '2026-01-01T00:00:00.000Z', NULL, 1, ?)`, [
    snfVersionId, dairyId, snfChartId, JSON.stringify([{ fat: null, snf: '8.5', rate: '30.50' }]),
  ]);
  driver.run(`INSERT INTO local_rate_chart_versions (
    id, dairy_id, rate_chart_id, chart_name, version, basis, milk_type,
    effective_from, effective_until, active, entries_json
  ) VALUES (?, ?, ?, 'Cow FAT + SNF', 1, 'FAT_SNF', 'COW', '2026-01-01T00:00:00.000Z', NULL, 1, ?)`, [
    matrixVersionId, dairyId, matrixChartId, JSON.stringify([{ fat: '3.5', snf: '8.5', rate: '40.75' }]),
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
    rateBasis: 'FAT',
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
  it('quotes a collection from the cached rate table without creating a collection or outbox entry', () => {
    const { database, store } = seedStore();

    expect(store.quoteCollection(input())).toMatchObject({
      rate: '32.1250',
      grossAmount: '40.16',
      netAmount: '40.16',
      loanRecovery: '0.00',
      suggestedLoanRecovery: '0.00',
      rateChartId: chartId,
      rateChartVersionId: chartVersionId,
      rateChartVersion: 1,
      chartName: 'Cow standard',
    });
    expect(database.prepare('SELECT COUNT(*) AS count FROM local_collections').get()).toEqual({ count: 0 });
    expect(database.prepare('SELECT COUNT(*) AS count FROM sync_outbox').get()).toEqual({ count: 0 });
  });

  it('keeps all three rate bases active and quotes only the selected published basis', () => {
    const { database, store } = seedStore();

    expect(database.prepare(`SELECT COUNT(*) AS count FROM local_rate_chart_versions
      WHERE dairy_id = ? AND milk_type = 'COW' AND active = 1`).get(dairyId)).toEqual({ count: 3 });
    expect(store.quoteCollection(input({ rateBasis: 'SNF', snf: '8.5' }))).toMatchObject({
      rate: '30.5000', rateChartId: snfChartId, rateChartVersionId: snfVersionId, chartName: 'Cow SNF',
    });
    expect(store.quoteCollection(input({ rateBasis: 'FAT_SNF', snf: '8.5' }))).toMatchObject({
      rate: '40.7500', rateChartId: matrixChartId, rateChartVersionId: matrixVersionId, chartName: 'Cow FAT + SNF',
    });
    const saved = store.saveCollection(input({ rateBasis: 'FAT_SNF', snf: '8.5' }));
    expect(saved).toMatchObject({ rate: '40.7500', rateChartVersion: 1 });
    expect(database.prepare('SELECT rate_chart_id, rate_chart_version_id FROM local_collections').get()).toEqual({
      rate_chart_id: matrixChartId, rate_chart_version_id: matrixVersionId,
    });
  });

  it('uses the latest published chart for any collection date, regardless of its effective interval', () => {
    const { database, store } = seedStore();
    const latestVersionId = generatedIds[6]!;
    database.prepare(`UPDATE local_rate_chart_versions
      SET effective_until = '2026-10-10T13:38:32.000Z'
      WHERE dairy_id = ? AND id = ?`).run(dairyId, chartVersionId);
    database.prepare(`INSERT INTO local_rate_chart_versions (
      id, dairy_id, rate_chart_id, chart_name, version, basis, milk_type,
      effective_from, effective_until, active, entries_json
    ) VALUES (?, ?, ?, 'Cow standard', 2, 'FAT', 'COW', '2026-10-10T13:38:32.000Z', NULL, 1, ?)`)
      .run(latestVersionId, dairyId, chartId, JSON.stringify([{ fat: '3.5', snf: null, rate: '35.00' }]));

    expect(store.quoteCollection(input({ collectionDate: '2026-10-01', collectionTime: '05:45' })))
      .toMatchObject({ rate: '35.0000', rateChartVersionId: latestVersionId, rateChartVersion: 2 });
    expect(store.quoteCollection(input({ collectionDate: '2026-10-20', collectionTime: '18:30' })))
      .toMatchObject({ rate: '35.0000', rateChartVersionId: latestVersionId, rateChartVersion: 2 });
  });

  it('does not let an older dual-type cache permit Buffalo collection for a Cow customer', () => {
    const { database, store } = seedStore();
    database.prepare('UPDATE local_customers SET milk_types_json = ? WHERE dairy_id = ? AND id = ?')
      .run('["COW","BUFFALO"]', dairyId, customerId);

    expect(() => store.quoteCollection(input({
      milkType: 'BUFFALO',
    }))).toThrow('Milk type does not match this customer');
  });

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

  it('aggregates dashboard ranges and daily chart points without floating-point money totals', () => {
    const { store } = seedStore();
    store.saveCollection(input({ draftId: generatedIds[0]!, collectionDate: '2026-09-30', collectionTime: '18:40', shift: 'EVENING' }));
    store.saveCollection(input({ draftId: generatedIds[1]!, collectionDate: '2026-10-01' }));

    expect(store.getDashboardMetrics('2026-09-30', '2026-10-01')).toMatchObject({
      totalLiters: '2.5', totalPayable: '80.32', grossAmount: '80.32',
      morningLiters: '1.25', eveningLiters: '1.25', collectionCount: 2,
    });
    expect(store.getDashboardTrend('2026-09-30', '2026-10-01')).toMatchObject([
      { collectionDate: '2026-09-30', totalLiters: '1.25', totalPayable: '40.16', eveningLiters: '1.25', averageFat: '3.50' },
      { collectionDate: '2026-10-01', totalLiters: '1.25', totalPayable: '40.16', morningLiters: '1.25', averageFat: '3.50' },
    ]);
  });

  it('applies a server-acknowledged collection void locally only for a manager or owner', async () => {
    const { database, driver, store } = seedStore();
    driver.run(`INSERT INTO local_loans (
      id, dairy_id, customer_id, loan_code, principal_amount, reduction_per_collection,
      started_on, due_on, status, created_at, version
    ) VALUES (?, ?, ?, 'L-VOID', '10.00', '10.00', '2026-09-01', NULL, 'ACTIVE', '2026-09-01T00:00:00.000Z', 1)`, [loanId, dairyId, customerId]);
    const saved = store.saveCollection(input());
    expect(saved.loanRecovery).toBe('10.00');
    const [operation] = await store.claimBatch(10);
    expect(operation).toBeDefined();
    await store.markSynced(operation!.operationId, saved.id);
    driver.run("UPDATE local_loans SET status = 'COMPLETED', version = 2 WHERE dairy_id = ? AND id = ?", [dairyId, loanId]);

    expect(() => store.applyServerCollectionVoid(saved.id, '2026-10-01T01:00:00.000Z', 'Wrong customer', [{
      id: generatedIds[4]!, dairyId, loanId, collectionId: saved.id, idempotencyKey: generatedIds[5]!,
      kind: 'REVERSAL', amount: '-10.00', note: 'Malformed server reversal', createdBy: userId,
      createdAt: '2026-10-01T01:00:00.000Z',
    }])).toThrow(/invalid loan reversal/);
    expect(store.listRecentCollections()[0]?.voidedAt).toBeNull();

    expect(store.applyServerCollectionVoid(saved.id, '2026-10-01T01:00:00.000Z', 'Entered for the wrong customer', [{
      id: generatedIds[4]!, dairyId, loanId, collectionId: saved.id, idempotencyKey: generatedIds[5]!,
      kind: 'REVERSAL', amount: '10.00', note: 'Collection voided', createdBy: userId,
      createdAt: '2026-10-01T01:00:00.000Z',
    }], [{ id: loanId, status: 'ACTIVE', version: 3 }])).toBe(true);
    expect(store.listRecentCollections()[0]?.voidedAt).toBe('2026-10-01T01:00:00.000Z');
    expect(store.getDashboardMetrics('2026-10-01').collectionCount).toBe(0);
    expect(store.listLoans()[0]).toMatchObject({ status: 'ACTIVE', outstanding: '10.00', version: 3 });
    expect(store.listLoanLedger(loanId).map((row) => row.kind)).toContain('REVERSAL');
    expect(database.prepare("SELECT action FROM local_audit_events WHERE action = 'COLLECTION_VOIDED'").get()).toEqual({ action: 'COLLECTION_VOIDED' });

    const operatorStore = seedStore('OPERATOR').store;
    expect(() => operatorStore.applyServerCollectionVoid(saved.id, '2026-10-01T01:00:00.000Z', 'Wrong customer')).toThrow(/owner or manager/);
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

    expect(() => store.saveCollection(input({ role: 'OPERATOR', collectionDate: '2026-10-02', loanRecoveryOverride: '10.00' }))).toThrow(/owner or manager/);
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

  it('keeps synced loan ledger rows when their collection is not cached on this device', () => {
    const { database, driver, store } = seedStore();
    driver.run(`INSERT INTO local_loans (
      id, dairy_id, customer_id, loan_code, principal_amount, reduction_per_collection,
      started_on, due_on, status, created_at, version
    ) VALUES (?, ?, ?, 'L-003', '5000.00', '100.00', '2026-09-01', NULL, 'ACTIVE', '2026-09-01T00:00:00.000Z', 1)`, [loanId, dairyId, customerId]);

    store.upsertLoanTransactions([{
      id: generatedIds[0]!, dairyId, loanId, collectionId: '00000000-0000-4000-8000-000000000099',
      idempotencyKey: generatedIds[1]!, kind: 'COLLECTION_RECOVERY', amount: '-100.00',
      note: null, createdBy: userId, createdAt: '2026-09-02T05:00:00.000Z',
    }]);

    expect(database.prepare('SELECT collection_id, amount FROM local_loan_transactions').get()).toEqual({
      collection_id: '00000000-0000-4000-8000-000000000099',
      amount: '-100.00',
    });
    expect(store.listLoans()[0]).toMatchObject({ outstanding: '4900.00' });
  });

  it('migrates existing loan ledger rows and then accepts remote collection references', () => {
    const database = createDatabase(false);
    const driver = driverFor(database);
    driver.run(`INSERT INTO local_customers (id, dairy_id, customer_code, name, milk_type, active, version, updated_at)
      VALUES (?, ?, '001', 'Anita Rao', 'COW', 1, 1, '2026-09-01T00:00:00.000Z')`, [customerId, dairyId]);
    driver.run(`INSERT INTO local_loans (
      id, dairy_id, customer_id, loan_code, principal_amount, reduction_per_collection,
      started_on, status, created_at
    ) VALUES (?, ?, ?, 'L-004', '5000.00', '100.00', '2026-09-01', 'ACTIVE', '2026-09-01T00:00:00.000Z')`, [loanId, dairyId, customerId]);
    driver.run(`INSERT INTO local_loan_transactions (
      id, dairy_id, loan_id, collection_id, idempotency_key, kind, amount, note, created_by, created_at
    ) VALUES (?, ?, ?, NULL, ?, 'CREATED', '0.00', 'Loan issued', ?, '2026-09-01T00:00:00.000Z')`, [generatedIds[0]!, dairyId, loanId, generatedIds[1]!, userId]);

    database.exec(readFileSync(new URL('../sqlite/004_local_loan_transaction_collection_reference.sql', import.meta.url), 'utf8'));
    const store = new LocalDairyStore(driver, { dairyId, userId, deviceId, role: 'OWNER' }, () => generatedIds[2]!);
    expect(database.prepare('SELECT COUNT(*) AS count FROM local_loan_transactions').get()).toEqual({ count: 1 });
    store.upsertLoanTransactions([
      {
        id: generatedIds[0]!, dairyId, loanId, collectionId: null,
        idempotencyKey: generatedIds[1]!, kind: 'CREATED', amount: '0.00',
        note: 'Loan issued', createdBy: userId, createdAt: '2026-09-01T00:00:00.000Z',
      },
      {
        id: generatedIds[3]!, dairyId, loanId, collectionId: '00000000-0000-4000-8000-000000000099',
        idempotencyKey: generatedIds[4]!, kind: 'COLLECTION_RECOVERY', amount: '-100.00',
        note: null, createdBy: userId, createdAt: '2026-09-02T05:00:00.000Z',
      },
    ]);

    expect(database.prepare('SELECT COUNT(*) AS count FROM local_loan_transactions').get()).toEqual({ count: 2 });
    expect(database.prepare('SELECT collection_id FROM local_loan_transactions WHERE id = ?').get(generatedIds[3]!)).toEqual({
      collection_id: '00000000-0000-4000-8000-000000000099',
    });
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

  it('reports tenant-scoped queue totals and actionable conflict details', async () => {
    const { store } = seedStore();
    const saved = store.saveCollection(input());
    const operation = (await store.claimBatch(20))[0]!;
    expect(store.getSyncStatus()).toMatchObject({ pendingCount: 0, syncingCount: 1, conflictCount: 0, syncedCount: 0 });

    await store.markConflict(operation.operationId, '42501', 'The dairy membership must be checked.');
    expect(store.getSyncStatus()).toMatchObject({
      pendingCount: 0,
      syncingCount: 0,
      retryCount: 0,
      conflictCount: 1,
      conflicts: [{
        operationId: operation.operationId,
        receiptNumber: saved.receiptNumber,
        customerCode: '001',
        customerName: 'Anita Rao',
        netAmount: '40.16',
        errorCode: '42501',
        message: 'The dairy membership must be checked.',
      }],
    });

    await store.scheduleRetry(operation.operationId, 'USER_RETRY', 'Retry requested', '2026-10-01T00:15:00.000Z');
    expect(store.getSyncStatus()).toMatchObject({ retryCount: 1, conflictCount: 0, conflicts: [] });
    const [retried] = await store.claimBatch(20);
    await store.markSynced(retried!.operationId, retried!.entityId);
    expect(store.getSyncStatus()).toMatchObject({ syncedCount: 1, lastSyncedAt: '2026-10-01T00:15:00.000Z' });
  });

  it('keeps a 1,000-entry collection queue unique and retries one deferred operation exactly once', async () => {
    let now = new Date('2026-10-01T00:15:00.000Z');
    const { database, store } = seedStore('OWNER', () => now);
    const collectionCount = 1_000;
    for (let index = 0; index < collectionCount; index += 1) {
      const draftId = `00000000-0000-4000-8000-${String(10_000 + index).padStart(12, '0')}`;
      const collectionDate = new Date(Date.UTC(2026, 9, 1 + index, 12)).toISOString().slice(0, 10);
      store.saveCollection(input({ draftId, collectionDate }));
    }

    const identities = database.prepare(`
      SELECT COUNT(*) AS total, COUNT(DISTINCT receipt_number) AS receipts,
        COUNT(DISTINCT id) AS collections FROM local_collections
    `).get();
    expect(identities).toEqual({ total: collectionCount, receipts: collectionCount, collections: collectionCount });
    expect(database.prepare('SELECT COUNT(*) AS count FROM sync_outbox').get()).toEqual({ count: collectionCount });

    const firstBatch = await store.claimBatch(500);
    expect(firstBatch).toHaveLength(100);
    const deferred = firstBatch[0]!;
    const retryAt = new Date(now.getTime() + 60_000).toISOString();
    await store.scheduleRetry(deferred.operationId, 'NETWORK_ERROR', 'temporary outage', retryAt);
    for (const operation of firstBatch.slice(1)) {
      await store.markSynced(operation.operationId, operation.entityId);
    }

    let processed = firstBatch.length;
    while (processed < collectionCount) {
      const batch = await store.claimBatch(100);
      expect(batch.length).toBeGreaterThan(0);
      expect(batch.some((operation) => operation.operationId === deferred.operationId)).toBe(false);
      for (const operation of batch) {
        await store.markSynced(operation.operationId, operation.entityId);
      }
      processed += batch.length;
    }
    expect(await store.claimBatch(100)).toHaveLength(0);

    now = new Date(retryAt);
    const retriedBatch = await store.claimBatch(100);
    expect(retriedBatch).toHaveLength(1);
    expect(retriedBatch[0]).toMatchObject({ operationId: deferred.operationId, attemptCount: 2 });
    await store.markSynced(deferred.operationId, deferred.entityId);

    expect(database.prepare("SELECT COUNT(*) AS count FROM sync_outbox WHERE state <> 'SYNCED'").get()).toEqual({ count: 0 });
    expect(database.prepare('SELECT COUNT(*) AS count FROM local_collections WHERE sync_status <> \'SYNCED\'').get()).toEqual({ count: 0 });
    expect(database.prepare('SELECT attempt_count FROM sync_outbox WHERE operation_id = ?').get(deferred.operationId)).toEqual({ attempt_count: 2 });
    expect(database.prepare('SELECT COUNT(DISTINCT operation_id) AS count FROM sync_outbox').get()).toEqual({ count: collectionCount });
  });

  it('rejects reference data from a different dairy without writing it locally', () => {
    const { database, store } = seedStore();
    expect(() => store.upsertCustomers([{
      id: '00000000-0000-4000-8000-000000000020', dairyId: '00000000-0000-4000-8000-000000000099',
      customerCode: 'X-1', name: 'Other dairy customer', mobile: null, address: null,
      milkType: 'COW', joiningDate: '2026-09-01', active: true, version: 1, updatedAt: '2026-09-29T00:00:00.000Z',
    }])).toThrow(/different dairy/);
    expect(database.prepare('SELECT COUNT(*) AS count FROM local_customers').get()).toEqual({ count: 1 });
  });

  it('lists tenant-scoped cached rate chart versions for offline review', () => {
    const { store } = seedStore();
    store.upsertRateChartVersions([{
      id: chartVersionId, dairyId, chartId, chartName: 'Cow Standard', version: 2,
      basis: 'FAT', milkType: 'COW', effectiveFrom: '2026-09-29T00:00:00.000Z',
      effectiveUntil: null, active: true, entries: [{ fat: '3.5', snf: null, rate: '34.00' }],
    }]);
    expect(store.listRateChartVersions()).toContainEqual({
      id: chartVersionId, dairyId, chartId, chartName: 'Cow Standard', version: 2,
      basis: 'FAT', milkType: 'COW', effectiveFrom: '2026-09-29T00:00:00.000Z',
      effectiveUntil: null, active: true, entries: [{ fat: '3.5', snf: null, rate: '34.00' }],
    });
    store.upsertRateChartVersions([]);
    expect(store.listRateChartVersions().filter((version) => version.active)).toHaveLength(0);
  });

  it('persists only supported navigation pages per dairy user', () => {
    const { store } = seedStore();
    store.saveNavigationPage('Daily collection');
    expect(store.getNavigationPage()).toBe('Daily collection');
    expect(() => store.saveNavigationPage('arbitrary://route')).toThrow(/not supported/);
  });
});
