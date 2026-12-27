import { app, BrowserWindow, dialog, ipcMain, protocol, safeStorage, session } from 'electron';
import { readFile, rename, writeFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createServer } from 'node:http';
import { randomBytes, randomUUID } from 'node:crypto';
import { request as httpsRequest } from 'node:https';
import { existsSync } from 'node:fs';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { LocalDairyStore, type CollectionSnapshot, type LocalSqliteDriver, type MilkSaleSnapshot } from '@dairyflow/database/local-store';
import { renderCollectionReportHtml, renderDailyReceiptHtml, renderLoanStatusHtml, renderMilkSaleReceiptHtml, renderSettlementStatementHtml, settlementStatementPageSize, RECEIPT_PAGE_SIZE } from '@dairyflow/printing';
import {
  collectionInputIpcSchema,
  collectionReportPrintIpcSchema,
  collectionVoidLocalIpcSchema,
  customerSnapshotsSchema,
  serverCollectionSnapshotsSchema,
  serverMilkSaleSnapshotsSchema,
  dairyContextSchema,
  dairyLookupIpcSchema,
  draftIdIpcSchema,
  draftIpcSchema,
  listCollectionsIpcSchema,
  listMilkSalesIpcSchema,
  milkSaleInputIpcSchema,
  milkSaleReceiptPrintIpcSchema,
  listLoansIpcSchema,
  loanLedgerIpcSchema,
  loanStatusPdfIpcSchema,
  navigationPageIpcSchema,
  loanSnapshotsSchema,
  loanTransactionSnapshotsSchema,
  outboxConflictIpcSchema,
  outboxRetryIpcSchema,
  outboxStatusIpcSchema,
  rateChartSnapshotsSchema,
  receiptPrintIpcSchema,
  printerSettingsIpcSchema,
  printerTestIpcSchema,
  searchCustomersIpcSchema,
  settlementStatementPrintIpcSchema,
  secureStorageReadSchema,
  secureStorageWriteSchema,
} from './ipc-schemas.js';
import { openEncryptedDatabase, type LocalDatabase } from './local-database.js';
import { isTrustedRendererUrl } from './renderer-security.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
protocol.registerSchemesAsPrivileged([{
  scheme: 'gayatri',
  privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true },
}]);
const databaseKeyName = 'dairyflow.database-key';
const defaultPrinterSettings = { dailyReceiptPrinter: null, settlementPrinter: null, silentPrintEnabled: false } as const;
const remoteGayatriFrontendUrl = 'https://dairyflow-api.vinayvikasgaikwad.workers.dev/app/gayatri.html';
let localDatabase: LocalDatabase | null = null;
let localDatabaseReady = false;
let localDatabaseError: string | null = null;
let isRateStorageMigrationActive = false;
let activeContext: { dairyId: string; userId: string; role: 'OWNER' | 'MANAGER' | 'OPERATOR' } | null = null;

function trustedSender(url: string): boolean {
  return isTrustedRendererUrl(url, join(__dirname, '../renderer/index.html'), process.env.ELECTRON_RENDERER_URL);
}

function isGayatriFrontendUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'gayatri:' && parsed.hostname === 'app' && parsed.pathname === '/gayatri.html';
  } catch {
    return false;
  }
}

function assertTrustedSender(url: string): void {
  if (!trustedSender(url) && !isGayatriFrontendUrl(url)) throw new Error('Untrusted IPC sender');
}

async function loadGayatriFrontend(): Promise<Buffer> {
  const bundledPath = app.isPackaged
    ? join(process.resourcesPath, 'gayatri-frontend', 'gayatri.html')
    : join(app.getAppPath(), '..', '..', 'packages', 'gayatri-frontend', 'assets', 'gayatri.html');
  const cachedPath = join(app.getPath('userData'), 'gayatri-frontend.html');
  const isCompatibleFrontend = (html: string) => html.includes('<!DOCTYPE html>') && html.includes('app-startup')
    && html.includes('<meta name="gayatri-receipt-layout" content="75x90-v2">')
    && html.includes('<meta name="gayatri-collection-date" content="v1">');
  try {
    const response = await fetch(remoteGayatriFrontendUrl, { signal: AbortSignal.timeout(6_000) });
    if (!response.ok) throw new Error(`Frontend update returned ${response.status}`);
    const source = Buffer.from(await response.arrayBuffer());
    const html = source.toString('utf8');
    if (source.length < 10_000 || source.length > 5_000_000 || !isCompatibleFrontend(html)) {
      throw new Error('Frontend update did not pass validation');
    }
    await mkdir(app.getPath('userData'), { recursive: true });
    await writeFile(cachedPath, source, { mode: 0o600 });
    return source;
  } catch {
    try {
      const cached = await readFile(cachedPath);
      if (isCompatibleFrontend(cached.toString('utf8'))) return cached;
    } catch { /* Use the bundled frontend when no compatible cache exists. */ }
    return readFile(bundledPath);
  }
}

const secureStorePath = () => join(app.getPath('userData'), 'secure-storage.json');

async function readEncryptedStore(): Promise<Record<string, string>> {
  try {
    const contents = await readFile(secureStorePath(), 'utf8');
    const parsed: unknown = JSON.parse(contents);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return parsed as Record<string, string>;
  } catch {
    return {};
  }
}

async function writeEncryptedStore(store: Record<string, string>): Promise<void> {
  const path = secureStorePath();
  await mkdir(app.getPath('userData'), { recursive: true });
  const temporaryPath = `${path}.${randomUUID()}.tmp`;
  await writeFile(temporaryPath, JSON.stringify(store), { encoding: 'utf8', mode: 0o600 });
  await rename(temporaryPath, path);
}

async function readPrinterSettings() {
  if (!activeContext) throw new Error('A verified dairy session is required for printer preferences');
  const key = `dairyflow.printer-settings:${activeContext.dairyId}`;
  const store = await readEncryptedStore();
  const saved = store[key];
  if (!saved) return defaultPrinterSettings;
  try { return printerSettingsIpcSchema.parse(JSON.parse(decryptedValue(saved))); }
  catch { return defaultPrinterSettings; }
}

async function printerOptions(document: 'RECEIPT' | 'A5') {
  const settings = await readPrinterSettings();
  const deviceName = document === 'RECEIPT' ? settings.dailyReceiptPrinter : settings.settlementPrinter;
  return {
    silent: settings.silentPrintEnabled,
    ...(deviceName ? { deviceName } : {}),
  };
}

function encryptedValue(value: string): string {
  if (!safeStorage.isEncryptionAvailable()) throw new Error('OS secure storage is unavailable');
  return safeStorage.encryptString(value).toString('base64');
}

function decryptedValue(value: string): string {
  if (!safeStorage.isEncryptionAvailable()) throw new Error('OS secure storage is unavailable');
  return safeStorage.decryptString(Buffer.from(value, 'base64'));
}

function postJson(url: URL, body: unknown, timeoutMs: number): Promise<{ statusCode: number; body: unknown }> {
  return new Promise((resolve, reject) => {
    const requestBody = JSON.stringify(body);
    const request = httpsRequest(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json',
        'content-length': Buffer.byteLength(requestBody),
      },
    }, (response) => {
      const chunks: Buffer[] = [];
      response.on('data', (chunk: Buffer | string) => {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      });
      response.on('end', () => {
        let parsedBody: unknown = null;
        try { parsedBody = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { /* Keep an unreadable response empty. */ }
        resolve({ statusCode: response.statusCode || 0, body: parsedBody });
      });
    });
    request.setTimeout(timeoutMs, () => request.destroy(new Error('Dairy lookup timed out')));
    request.on('error', reject);
    request.end(requestBody);
  });
}

async function getDatabaseKey(): Promise<string> {
  const store = await readEncryptedStore();
  const storedValue = store[databaseKeyName];
  if (storedValue) return decryptedValue(storedValue);
  const key = randomBytes(32).toString('hex');
  store[databaseKeyName] = encryptedValue(key);
  await writeEncryptedStore(store);
  return key;
}

async function getOrCreateDeviceId(): Promise<string> {
  const store = await readEncryptedStore();
  const existing = store['dairyflow.device-id'];
  if (existing) return decryptedValue(existing);
  const deviceId = randomUUID();
  store['dairyflow.device-id'] = encryptedValue(deviceId);
  await writeEncryptedStore(store);
  return deviceId;
}

function localStore(): LocalDairyStore {
  if (!localDatabase || !activeContext) throw new Error('A verified dairy session is required for local data');
  const database = localDatabase;
  const driver: LocalSqliteDriver = {
    exec(sql) { database.exec(sql); },
    run(sql, params = []) {
      const result = database.prepare(sql).run(...params) as { changes: number | bigint; lastInsertRowid: number | bigint };
      return { changes: Number(result.changes), lastInsertRowId: result.lastInsertRowid };
    },
    get<T>(sql: string, params: readonly (string | number | null | Uint8Array)[] = []) { return database.prepare(sql).get(...params) as T | undefined; },
    all<T>(sql: string, params: readonly (string | number | null | Uint8Array)[] = []) { return database.prepare(sql).all(...params) as T[]; },
    transaction<T>(work: () => T): T {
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
  return new LocalDairyStore(driver, { ...activeContext, deviceId: deviceIdCache }, randomUUID);
}

let deviceIdCache = '';

function localSchemaPath(): string {
  return localMigrationPath(1);
}

function localMigrationPath(version: number): string {
  const names: Record<number, string> = {
    1: '001_local_first.sql',
    2: '002_operational.sql',
    3: '003_operational.sql',
    4: '004_local_loan_transaction_collection_reference.sql',
    5: '005_milk_sales.sql',
  };
  const migration = names[version];
  if (!migration) throw new Error('Local database migration is not supported');
  return app.isPackaged
    ? join(process.resourcesPath, 'database', migration)
    : join(__dirname, '../../../../packages/database/sqlite', migration);
}

async function openLocalDatabase(): Promise<void> {
  if (!safeStorage.isEncryptionAvailable()) {
    localDatabaseError = 'OS-backed encryption is unavailable';
    return;
  }
  try {
    const key = await getDatabaseKey();
    const database = openEncryptedDatabase(join(app.getPath('userData'), 'dairyflow.sqlite'), key);

    const hasMigrations = database.prepare(
      "SELECT 1 AS found FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'",
    ).get() as { found: number } | undefined;
    if (!hasMigrations) {
      if (!existsSync(localSchemaPath())) throw new Error('Local database schema is unavailable');
      database.exec(readFileSync(localSchemaPath(), 'utf8'));
      database.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)')
        .run(1, new Date().toISOString());
    }
    const currentMigration = database.prepare('SELECT COALESCE(MAX(version), 0) AS version FROM schema_migrations').get() as { version: number };
    for (let version = currentMigration.version + 1; version <= 5; version += 1) {
      const path = localMigrationPath(version);
      if (!existsSync(path)) throw new Error('Local database schema is unavailable');
      database.exec(readFileSync(path, 'utf8'));
      database.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)')
        .run(version, new Date().toISOString());
    }
    localDatabase = database;
    localDatabaseReady = true;
    localDatabaseError = null;
  } catch {
    localDatabase?.close();
    localDatabase = null;
    localDatabaseReady = false;
    localDatabaseError = 'The encrypted local database could not be opened';
  }
}

ipcMain.handle('dairyflow:secure:get', async (event, input: unknown) => {
  assertTrustedSender(event.senderFrame?.url ?? '');
  const { key } = secureStorageReadSchema.parse(input);
  const store = await readEncryptedStore();
  const value = store[key];
  return value ? decryptedValue(value) : null;
});

ipcMain.handle('dairyflow:secure:set', async (event, input: unknown) => {
  assertTrustedSender(event.senderFrame?.url ?? '');
  const { key, value } = secureStorageWriteSchema.parse(input);
  const store = await readEncryptedStore();
  store[key] = encryptedValue(value);
  await writeEncryptedStore(store);
});

ipcMain.handle('dairyflow:secure:remove', async (event, input: unknown) => {
  assertTrustedSender(event.senderFrame?.url ?? '');
  const { key } = secureStorageReadSchema.parse(input);
  const store = await readEncryptedStore();
  delete store[key];
  await writeEncryptedStore(store);
});

ipcMain.handle('dairyflow:context:activate', async (event, input: unknown) => {
  assertTrustedSender(event.senderFrame?.url ?? '');
  const context = dairyContextSchema.parse(input);
  if (!localDatabaseReady) throw new Error('Encrypted local storage is unavailable');
  deviceIdCache = await getOrCreateDeviceId();
  activeContext = { dairyId: context.dairyId, userId: context.userId, role: context.role };
  localStore().requeueInterruptedOperations();
  const store = await readEncryptedStore();
  store['dairyflow.active-context'] = encryptedValue(JSON.stringify({ ...context, lastVerifiedAt: context.lastVerifiedAt ?? new Date().toISOString() }));
  await writeEncryptedStore(store);
  return { deviceId: deviceIdCache };
});

ipcMain.handle('dairyflow:context:get', async (event) => {
  assertTrustedSender(event.senderFrame?.url ?? '');
  const store = await readEncryptedStore();
  const stored = store['dairyflow.active-context'];
  if (!stored) return null;
  try {
    return dairyContextSchema.parse(JSON.parse(decryptedValue(stored)));
  } catch {
    return null;
  }
});

ipcMain.handle('dairyflow:context:deactivate', async (event) => {
  assertTrustedSender(event.senderFrame?.url ?? '');
  activeContext = null;
  const store = await readEncryptedStore();
  delete store['dairyflow.active-context'];
  await writeEncryptedStore(store);
});

ipcMain.handle('dairyflow:device:id', async (event) => {
  assertTrustedSender(event.senderFrame?.url ?? '');
  if (!activeContext) throw new Error('A verified dairy session is required');
  deviceIdCache = await getOrCreateDeviceId();
  return deviceIdCache;
});

ipcMain.handle('dairyflow:local:customers:upsert', (event, input: unknown) => {
  assertTrustedSender(event.senderFrame?.url ?? '');
  const customers = customerSnapshotsSchema.parse(input).map((customer) => ({
    ...customer,
    milkTypes: customer.milkTypes ?? [customer.milkType],
  }));
  localStore().upsertCustomers(customers);
});

ipcMain.handle('dairyflow:local:charts:upsert', (event, input: unknown) => {
  assertTrustedSender(event.senderFrame?.url ?? '');
  localStore().upsertRateChartVersions(rateChartSnapshotsSchema.parse(input));
});

ipcMain.handle('dairyflow:local:loans:upsert', (event, input: unknown) => {
  assertTrustedSender(event.senderFrame?.url ?? '');
  localStore().upsertLoans(loanSnapshotsSchema.parse(input));
});

ipcMain.handle('dairyflow:local:loan-transactions:upsert', (event, input: unknown) => {
  assertTrustedSender(event.senderFrame?.url ?? '');
  localStore().upsertLoanTransactions(loanTransactionSnapshotsSchema.parse(input));
});

ipcMain.handle('dairyflow:local:server-collections:upsert', (event, input: unknown) => {
  assertTrustedSender(event.senderFrame?.url ?? '');
  localStore().upsertServerCollections(serverCollectionSnapshotsSchema.parse(input) as CollectionSnapshot[]);
});

ipcMain.handle('dairyflow:local:server-sales:upsert', (event, input: unknown) => {
  assertTrustedSender(event.senderFrame?.url ?? '');
  localStore().upsertServerMilkSales(serverMilkSaleSnapshotsSchema.parse(input) as MilkSaleSnapshot[]);
});

ipcMain.handle('dairyflow:local:customers:search', (event, input: unknown) => {
  assertTrustedSender(event.senderFrame?.url ?? '');
  const request = searchCustomersIpcSchema.parse(input);
  return localStore().searchCustomers(request.query, request.limit);
});

ipcMain.handle('dairyflow:local:customers:list', (event) => {
  assertTrustedSender(event.senderFrame?.url ?? '');
  return localStore().listCustomers(1000);
});

ipcMain.handle('dairyflow:local:loans:suggestion', (event, input: unknown) => {
  assertTrustedSender(event.senderFrame?.url ?? '');
  const request = z.object({ customerId: z.uuid() }).strict().parse(input);
  return localStore().getLoanRecoverySuggestion(request.customerId);
});

ipcMain.handle('dairyflow:local:loans:list', (event, input: unknown) => {
  assertTrustedSender(event.senderFrame?.url ?? '');
  if (!activeContext || !['OWNER', 'MANAGER'].includes(activeContext.role)) throw new Error('Loan management requires owner or manager access');
  const request = listLoansIpcSchema.parse(input);
  return localStore().listLoans(request.limit);
});

ipcMain.handle('dairyflow:local:loans:ledger', (event, input: unknown) => {
  assertTrustedSender(event.senderFrame?.url ?? '');
  if (!activeContext || !['OWNER', 'MANAGER'].includes(activeContext.role)) throw new Error('Loan management requires owner or manager access');
  const request = loanLedgerIpcSchema.parse(input);
  return localStore().listLoanLedger(request.loanId, request.limit);
});

ipcMain.handle('dairyflow:local:collections:save', (event, input: unknown) => {
  assertTrustedSender(event.senderFrame?.url ?? '');
  return localStore().saveCollection(collectionInputIpcSchema.parse(input));
});

ipcMain.handle('dairyflow:local:collections:quote', (event, input: unknown) => {
  assertTrustedSender(event.senderFrame?.url ?? '');
  return localStore().quoteCollection(collectionInputIpcSchema.parse(input));
});

ipcMain.handle('dairyflow:local:collections:list', (event, input: unknown) => {
  assertTrustedSender(event.senderFrame?.url ?? '');
  const request = listCollectionsIpcSchema.parse(input);
  const filter = Object.fromEntries(Object.entries(request).filter(([, value]) => value !== undefined));
  return localStore().listRecentCollections(request.limit, request.offset, filter);
});

ipcMain.handle('dairyflow:local:sales:save', (event, input: unknown) => {
  assertTrustedSender(event.senderFrame?.url ?? '');
  const request = milkSaleInputIpcSchema.parse(input);
  return localStore().saveMilkSale({
    milkType: request.milkType,
    quantityLiters: request.quantityLiters,
    rate: request.rate,
    soldAt: request.soldAt,
    ...(request.note !== undefined ? { note: request.note } : {}),
  });
});

ipcMain.handle('dairyflow:local:sales:list', (event, input: unknown) => {
  assertTrustedSender(event.senderFrame?.url ?? '');
  const request = listMilkSalesIpcSchema.parse(input);
  return localStore().listMilkSales(request.saleDate, request.limit);
});

ipcMain.handle('dairyflow:local:collections:voided', (event, input: unknown) => {
  assertTrustedSender(event.senderFrame?.url ?? '');
  if (!activeContext || !['OWNER', 'MANAGER'].includes(activeContext.role)) throw new Error('Only an owner or manager can void a collection');
  const request = collectionVoidLocalIpcSchema.parse(input);
  return localStore().applyServerCollectionVoid(
    request.collectionId, request.voidedAt, request.reason, request.loanReversals, request.loanStatusUpdates,
  );
});

ipcMain.handle('dairyflow:local:dashboard:metrics', (event, input: unknown) => {
  assertTrustedSender(event.senderFrame?.url ?? '');
  const request = z.object({ date: z.iso.date() }).strict().parse(input);
  return localStore().getDashboardMetrics(request.date);
});

ipcMain.handle('dairyflow:local:draft:save', (event, input: unknown) => {
  assertTrustedSender(event.senderFrame?.url ?? '');
  const request = draftIpcSchema.parse(input);
  localStore().saveDraft(request.draftId, request.draft);
});

ipcMain.handle('dairyflow:local:draft:get', (event, input: unknown) => {
  assertTrustedSender(event.senderFrame?.url ?? '');
  const request = draftIdIpcSchema.parse(input);
  return localStore().getDraft(request.draftId);
});

ipcMain.handle('dairyflow:local:navigation:get', (event) => {
  assertTrustedSender(event.senderFrame?.url ?? '');
  return localStore().getNavigationPage();
});

ipcMain.handle('dairyflow:local:navigation:set', (event, input: unknown) => {
  assertTrustedSender(event.senderFrame?.url ?? '');
  const request = navigationPageIpcSchema.parse(input);
  localStore().saveNavigationPage(request.page);
});

ipcMain.handle('dairyflow:local:outbox:claim', async (event, input: unknown) => {
  assertTrustedSender(event.senderFrame?.url ?? '');
  const request = z.object({ limit: z.number().int().min(1).max(100) }).strict().parse(input);
  return localStore().claimBatch(request.limit);
});

ipcMain.handle('dairyflow:local:outbox:synced', async (event, input: unknown) => {
  assertTrustedSender(event.senderFrame?.url ?? '');
  const request = z.object({ operationId: z.uuid(), serverId: z.uuid() }).strict().parse(input);
  await localStore().markSynced(request.operationId, request.serverId);
});

ipcMain.handle('dairyflow:local:outbox:conflict', async (event, input: unknown) => {
  assertTrustedSender(event.senderFrame?.url ?? '');
  const request = outboxConflictIpcSchema.parse(input);
  await localStore().markConflict(request.operationId, request.code, request.message);
});

ipcMain.handle('dairyflow:local:outbox:retry', async (event, input: unknown) => {
  assertTrustedSender(event.senderFrame?.url ?? '');
  const request = outboxRetryIpcSchema.parse(input);
  await localStore().scheduleRetry(request.operationId, request.code, request.message, request.retryAt);
});

ipcMain.handle('dairyflow:local:outbox:status', (event, input: unknown) => {
  assertTrustedSender(event.senderFrame?.url ?? '');
  const request = outboxStatusIpcSchema.parse(input);
  return localStore().getSyncStatus(request.limit);
});

ipcMain.handle('dairyflow:printers:list', async (event) => {
  assertTrustedSender(event.senderFrame?.url ?? '');
  const printers = await event.sender.getPrintersAsync();
  return printers.map((printer) => ({
    name: printer.name.slice(0, 256),
    displayName: (printer.displayName || printer.name).slice(0, 256),
  }));
});

ipcMain.handle('dairyflow:printers:get-settings', async (event) => {
  assertTrustedSender(event.senderFrame?.url ?? '');
  return readPrinterSettings();
});

ipcMain.handle('dairyflow:printers:save-settings', async (event, input: unknown) => {
  assertTrustedSender(event.senderFrame?.url ?? '');
  const settings = printerSettingsIpcSchema.parse(input);
  const names = new Set((await event.sender.getPrintersAsync()).map((printer) => printer.name));
  if ((settings.dailyReceiptPrinter && !names.has(settings.dailyReceiptPrinter))
      || (settings.settlementPrinter && !names.has(settings.settlementPrinter))) {
    throw new Error('A selected printer is no longer available. Detect printers and choose again.');
  }
  if (!activeContext) throw new Error('A verified dairy session is required for printer preferences');
  const store = await readEncryptedStore();
  store[`dairyflow.printer-settings:${activeContext.dairyId}`] = encryptedValue(JSON.stringify(settings));
  await writeEncryptedStore(store);
});

ipcMain.handle('dairyflow:printers:test-print', async (event, input: unknown) => {
  assertTrustedSender(event.senderFrame?.url ?? '');
  const { document } = printerTestIpcSchema.parse(input);
  const pageSize = document === 'RECEIPT'
    ? { width: 75_000, height: 90_000 }
    : { width: 148_000, height: 210_000 };
  const label = document === 'RECEIPT' ? '75mm receipt test' : 'A5 settlement test page';
  const html = `<!doctype html><html><head><meta charset="utf-8"><style>@page{size:${document === 'RECEIPT' ? '75mm 90mm' : '148mm 210mm'};margin:0}*{box-sizing:border-box}html,body{margin:0;padding:0}body{font:12px Arial,sans-serif;color:#111;text-align:center}h1{font-size:16px;margin:4px 0}p{margin:4px}</style></head><body><h1>DairyFlow</h1><p>${label}</p><p>Printer setup check</p></body></html>`;
  const printWindow = createPrintWindow();
  try {
    await printWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
    return await new Promise<boolean>((resolve) => {
      void printerOptions(document).then((options) => printWindow.webContents.print({
        ...options, printBackground: true, pageSize, margins: { marginType: 'none' },
      }, (success) => { if (!printWindow.isDestroyed()) printWindow.close(); resolve(success); }))
        .catch(() => { if (!printWindow.isDestroyed()) printWindow.close(); resolve(false); });
    });
  } catch {
    if (!printWindow.isDestroyed()) printWindow.close();
    return false;
  }
});

ipcMain.handle('dairyflow:print:daily-receipt', async (event, input: unknown) => {
  assertTrustedSender(event.senderFrame?.url ?? '');
  const model = receiptPrintIpcSchema.parse(input);
  const html = renderDailyReceiptHtml(model);
  const printWindow = new BrowserWindow({
    show: false,
    width: 420,
    height: 560,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true },
  });
  try {
    await printWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
    const configuredPrinter = await printerOptions('RECEIPT');
    return await new Promise<boolean>((resolve) => {
      printWindow.webContents.print({
        ...configuredPrinter,
        printBackground: true,
        pageSize: RECEIPT_PAGE_SIZE, scaleFactor: 100,
        margins: { marginType: 'none' },
      }, (success) => {
        if (!printWindow.isDestroyed()) printWindow.close();
        resolve(success);
      });
    });
  } catch {
    if (!printWindow.isDestroyed()) printWindow.close();
    return false;
  }
});

ipcMain.handle('dairyflow:export:daily-receipt-pdf', async (event, input: unknown) => {
  assertTrustedSender(event.senderFrame?.url ?? '');
  const model = receiptPrintIpcSchema.parse(input);
  const filename = `DairyFlow-${model.receiptNumber.replace(/[^A-Za-z0-9-]/g, '-')}.pdf`;
  return exportPdf(renderDailyReceiptHtml(model), filename, RECEIPT_PAGE_SIZE);
});

ipcMain.handle('dairyflow:print:milk-sale-receipt', async (event, input: unknown) => {
  assertTrustedSender(event.senderFrame?.url ?? '');
  const model = milkSaleReceiptPrintIpcSchema.parse(input);
  const printWindow = createPrintWindow();
  try {
    await printWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(renderMilkSaleReceiptHtml(model))}`);
    const configuredPrinter = await printerOptions('RECEIPT');
    return await new Promise<boolean>((resolve) => {
      printWindow.webContents.print({
        ...configuredPrinter, printBackground: true, pageSize: RECEIPT_PAGE_SIZE, scaleFactor: 100,
        margins: { marginType: 'none' },
      }, (success) => { if (!printWindow.isDestroyed()) printWindow.close(); resolve(success); });
    });
  } catch {
    if (!printWindow.isDestroyed()) printWindow.close();
    return false;
  }
});

ipcMain.handle('dairyflow:export:milk-sale-pdf', async (event, input: unknown) => {
  assertTrustedSender(event.senderFrame?.url ?? '');
  const model = milkSaleReceiptPrintIpcSchema.parse(input);
  const filename = `DairyFlow-Sale-${model.receiptNumber.replace(/[^A-Za-z0-9-]/g, '-')}.pdf`;
  return exportPdf(renderMilkSaleReceiptHtml(model), filename, RECEIPT_PAGE_SIZE);
});

ipcMain.handle('dairyflow:print:settlement', async (event, input: unknown) => {
  assertTrustedSender(event.senderFrame?.url ?? '');
  const model = settlementStatementPrintIpcSchema.parse(input);
  const printWindow = createPrintWindow();
  try {
    await printWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(renderSettlementStatementHtml(model))}`);
    const configuredPrinter = await printerOptions('A5');
    const pageSize = settlementStatementPageSize(model);
    return await new Promise<boolean>((resolve) => {
      printWindow.webContents.print({
        ...configuredPrinter, printBackground: true, pageSize, margins: { marginType: 'none' },
      }, (success) => { if (!printWindow.isDestroyed()) printWindow.close(); resolve(success); });
    });
  } catch {
    if (!printWindow.isDestroyed()) printWindow.close();
    return false;
  }
});

ipcMain.handle('dairyflow:export:settlement-pdf', async (event, input: unknown) => {
  assertTrustedSender(event.senderFrame?.url ?? '');
  const model = settlementStatementPrintIpcSchema.parse(input);
  const filename = `DairyFlow-${model.billNumber.replace(/[^A-Za-z0-9-]/g, '-')}.pdf`;
  return exportPdf(renderSettlementStatementHtml(model), filename, settlementStatementPageSize(model));
});

ipcMain.handle('dairyflow:export:loan-pdf', async (event, input: unknown) => {
  assertTrustedSender(event.senderFrame?.url ?? '');
  if (!activeContext || !['OWNER', 'MANAGER'].includes(activeContext.role)) throw new Error('Reduction records require owner or manager access');
  const model = loanStatusPdfIpcSchema.parse(input);
  const filename = `DairyFlow-Reduction-${model.loanCode.replace(/[^A-Za-z0-9-]/g, '-')}.pdf`;
  return exportPdf(renderLoanStatusHtml(model), filename, 'A4');
});

ipcMain.handle('dairyflow:export:collection-report-pdf', async (event, input: unknown) => {
  assertTrustedSender(event.senderFrame?.url ?? '');
  const model = collectionReportPrintIpcSchema.parse(input);
  const filename = `DairyFlow-Collections-${model.startsOn}-${model.endsOn}.pdf`;
  return exportPdf(renderCollectionReportHtml(model), filename, 'A4-LANDSCAPE');
});

function createPrintWindow(): BrowserWindow {
  return new BrowserWindow({
    show: false,
    width: 900,
    height: 1100,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true },
  });
}

const gayatriPrintHtmlSchema = z.object({
  html: z.string().min(1).max(20_000_000),
  kind: z.enum(['receipt', 'roll']),
});

let gayatriDocumentBusy = false;

// File loading avoids URL length limits for large batches of farmer bills.
async function withPrintDocument<T>(html: string, action: (window: BrowserWindow) => Promise<T>): Promise<T> {
  const directory = await mkdtemp(join(tmpdir(), 'gayatri-print-'));
  const printWindow = createPrintWindow();
  try {
    const file = join(directory, 'document.html');
    await writeFile(file, html, 'utf8');
    await printWindow.loadFile(file);
    await Promise.race([
      printWindow.webContents.executeJavaScript('document.fonts ? document.fonts.ready.then(() => true) : true'),
      new Promise<void>((resolve) => setTimeout(resolve, 5000)),
    ]);
    return await action(printWindow);
  } finally {
    if (!printWindow.isDestroyed()) printWindow.destroy();
    await rm(directory, { recursive: true, force: true }).catch((error) => console.warn('Print cleanup failed', error));
  }
}

ipcMain.handle('gayatri:print-html', async (event, input: unknown) => {
  if (!isGayatriFrontendUrl(event.senderFrame?.url ?? '')) throw new Error('Untrusted print request');
  const { html, kind } = gayatriPrintHtmlSchema.parse(input);
  if (gayatriDocumentBusy) return false;
  gayatriDocumentBusy = true;
  try {
    return await withPrintDocument(html, (printWindow) => new Promise<boolean>((resolve) => {
      const timeout = setTimeout(() => resolve(false), 180_000);
      printWindow.webContents.print({
        printBackground: true,
        margins: { marginType: 'none' },
        pageSize: kind === 'receipt' ? RECEIPT_PAGE_SIZE : 'A4',
        ...(kind === 'receipt' ? { scaleFactor: 100 } : {}),
      }, (success, reason) => {
        clearTimeout(timeout);
        if (!success) console.warn('Gayatri print failed', reason);
        resolve(success);
      });
    }));
  } catch (error) {
    console.warn('Gayatri print failed', error);
    return false;
  } finally {
    gayatriDocumentBusy = false;
  }
});

ipcMain.handle('gayatri:export-pdf', async (event, input: unknown) => {
  if (!isGayatriFrontendUrl(event.senderFrame?.url ?? '')) throw new Error('Untrusted PDF request');
  const { html, filename, kind } = z.object({
    html: z.string().min(1).max(20_000_000),
    filename: z.string().min(1).max(150),
    kind: z.enum(['receipt', 'roll']).default('roll'),
  }).parse(input);
  const safeName = filename.replace(/[^A-Za-z0-9._-]/g, '-').replace(/^\.+/, '');
  if (gayatriDocumentBusy) return 'FAILED';
  gayatriDocumentBusy = true;
  try {
    return await exportPdf(html, safeName.endsWith('.pdf') ? safeName : `${safeName}.pdf`, kind === 'receipt' ? RECEIPT_PAGE_SIZE : 'A4');
  } finally {
    gayatriDocumentBusy = false;
  }
});

async function exportPdf(html: string, filename: string, pageSize: 'A5' | 'A4' | 'A4-LANDSCAPE' | { width: number; height: number }): Promise<'SAVED' | 'CANCELLED' | 'FAILED'> {
  try {
    const options: Electron.SaveDialogOptions = {
      defaultPath: join(app.getPath('documents'), filename),
      filters: [{ name: 'PDF document', extensions: ['pdf'] }],
    };
    const parent = BrowserWindow.getFocusedWindow();
    const choice = parent ? await dialog.showSaveDialog(parent, options) : await dialog.showSaveDialog(options);
    if (choice.canceled || !choice.filePath) return 'CANCELLED';
    const pdf = await withPrintDocument(html, (printWindow) => printWindow.webContents.printToPDF({
      pageSize: typeof pageSize === 'object' && pageSize.width === RECEIPT_PAGE_SIZE.width && pageSize.height === RECEIPT_PAGE_SIZE.height
        ? { width: 75 / 25.4, height: 90 / 25.4 }
        : pageSize === 'A4-LANDSCAPE' ? 'A4' : typeof pageSize === 'object'
          ? { width: pageSize.width / 25400, height: pageSize.height / 25400 } : pageSize,
      ...(pageSize === 'A4-LANDSCAPE' ? { landscape: true } : {}),
      printBackground: true, preferCSSPageSize: true,
      margins: { top: 0, bottom: 0, left: 0, right: 0 },
    }));
    if (!pdf.length) throw new Error('PDF output was empty');
    await writeFile(choice.filePath, pdf);
    return 'SAVED';
  } catch (error) {
    console.warn('PDF export failed', error);
    return 'FAILED';
  }
}

ipcMain.handle('dairyflow:runtime', (event) => {
  assertTrustedSender(event.senderFrame?.url ?? '');
  return {
    version: app.getVersion(),
    secureStorageAvailable: safeStorage.isEncryptionAvailable(),
    localDatabaseReady,
    localDatabaseError,
  };
});

ipcMain.handle('dairyflow:dairy:resolve', async (event, input: unknown) => {
  assertTrustedSender(event.senderFrame?.url ?? '');
  const { dairyCode } = dairyLookupIpcSchema.parse(input);
  const baseUrl = process.env.VITE_CLOUDFLARE_API_BASE_URL;
  if (!baseUrl) throw new Error('Dairy lookup service is not configured');
  const url = new URL('/api/dairy/resolve', baseUrl);
  if (url.protocol !== 'https:') throw new Error('Dairy lookup service must use HTTPS');
  const result = await postJson(url, { dairyCode }, 8000);
  const body = result.body;
  if (result.statusCode < 200 || result.statusCode >= 300) {
    const message = body && typeof body === 'object' && 'error' in body && typeof body.error === 'string'
      ? body.error
      : 'Unable to verify this dairy code';
    throw new Error(message);
  }
  return z.object({ dairyId: z.uuid(), dairyName: z.string().min(1).max(120) }).parse(body);
});

function installContentSecurityPolicy(): void {
  const development = Boolean(process.env.ELECTRON_RENDERER_URL);
  const developmentSources = development ? " 'unsafe-eval' 'unsafe-inline' http://localhost:* ws://localhost:*" : '';
  const policy = [
    "default-src 'self'",
    "script-src 'self' data:" + developmentSources,
    "script-src-attr 'none'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    `font-src 'self' data:`,
    `connect-src 'self' https://*.supabase.co wss://*.supabase.co${development ? ' http://localhost:* ws://localhost:*' : ''}`,
    "object-src 'none'",
    "base-uri 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    callback({ responseHeaders: { ...details.responseHeaders, 'Content-Security-Policy': [policy] } });
  });
}

async function createWindow(): Promise<void> {
  const window = new BrowserWindow({
    width: 1440,
    height: 960,
    minWidth: 960,
    minHeight: 680,
    backgroundColor: '#f6f8fb',
    title: 'Gayatri Dudh Sankalen',
    icon: app.isPackaged ? join(process.resourcesPath, 'dairyflow.ico') : join(app.getAppPath(), 'assets/dairyflow.ico'),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      preload: join(__dirname, '../preload/gayatri-print.cjs'),
    },
  });
  window.webContents.on('will-navigate', (event, url) => {
    if (!trustedSender(url) && !isGayatriFrontendUrl(url)) event.preventDefault();
  });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  await window.loadURL('gayatri://app/gayatri.html?desktopShell=1');
}

const ratesStorageKey = 'gayatri_rates_data';
const ratesMigrationKey = 'gayatri_rates_dev_origin_migrated_v1';

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function parseStoredRates(value: string | null): Record<string, unknown> | null {
  if (!value) return null;
  try {
    const parsed: unknown = JSON.parse(value);
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function mergeRateHistory(targetValue: string | null, sourceValue: string): string | null {
  const source = parseStoredRates(sourceValue);
  if (!source) return null;
  const target = parseStoredRates(targetValue);
  if (!target) return JSON.stringify(source);

  const versions = new Map<string, Record<string, unknown>>();
  const addVersions = (value: unknown, replace: boolean) => {
    if (!Array.isArray(value)) return;
    for (const candidate of value) {
      if (!isRecord(candidate)) continue;
      const effectiveDate = typeof candidate.effectiveDate === 'string' ? candidate.effectiveDate : '';
      const id = typeof candidate.id === 'string' ? candidate.id : '';
      const key = effectiveDate || id;
      if (key && (replace || !versions.has(key))) versions.set(key, candidate);
    }
  };
  addVersions(target.versions, false);
  addVersions(source.versions, true);

  return JSON.stringify({
    ...target,
    ...source,
    versions: [...versions.values()].sort((left, right) => String(left.effectiveDate || '').localeCompare(String(right.effectiveDate || ''))),
  });
}

async function loadUrlWithTimeout(window: BrowserWindow, url: string, timeoutMs = 5000): Promise<void> {
  let timeout: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      window.loadURL(url),
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => reject(new Error(`Timed out loading ${url}`)), timeoutMs);
      }),
    ]);
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}

async function migrateDevelopmentRateStorage(): Promise<void> {
  isRateStorageMigrationActive = true;
  const legacyServer = createServer((_request, response) => {
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    response.end('<!doctype html><html><head><meta charset="utf-8"></head><body></body></html>');
  });
  let ownsLegacyServer = false;
  try {
    await new Promise<void>((resolve, reject) => {
      legacyServer.once('error', (error: NodeJS.ErrnoException) => {
        if (error.code === 'EADDRINUSE') resolve();
        else reject(error);
      });
      legacyServer.listen(5173, 'localhost', () => {
        ownsLegacyServer = true;
        resolve();
      });
    });

    const migrationWindow = new BrowserWindow({
      show: false,
      width: 8,
      height: 8,
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true },
    });
    try {
      await loadUrlWithTimeout(migrationWindow, 'http://localhost:5173/gayatri-rate-migration.html');
      const sourceValue = await migrationWindow.webContents.executeJavaScript(`localStorage.getItem(${JSON.stringify(ratesStorageKey)})`);
      if (typeof sourceValue !== 'string' || !parseStoredRates(sourceValue)) return;

      await loadUrlWithTimeout(migrationWindow, 'gayatri://app/storage-migration.html');
      const targetState = await migrationWindow.webContents.executeJavaScript(`({ marker: localStorage.getItem(${JSON.stringify(ratesMigrationKey)}), rates: localStorage.getItem(${JSON.stringify(ratesStorageKey)}) })`);
      if (targetState?.marker === '1') return;

      const mergedValue = mergeRateHistory(typeof targetState?.rates === 'string' ? targetState.rates : null, sourceValue);
      if (!mergedValue) return;
      const script = `localStorage.setItem(${JSON.stringify(ratesStorageKey)}, ${JSON.stringify(mergedValue)}); localStorage.setItem(${JSON.stringify(ratesMigrationKey)}, '1');`;
      await migrationWindow.webContents.executeJavaScript(script);
    } finally {
      if (!migrationWindow.isDestroyed()) migrationWindow.destroy();
    }
  } finally {
    if (ownsLegacyServer) {
      await new Promise<void>((resolve) => legacyServer.close(() => resolve()));
    }
    isRateStorageMigrationActive = false;
  }
}

function registerGayatriProtocol(): void {
  const protocolWithHandle = protocol as typeof protocol & {
    handle?: (scheme: string, handler: (request: { url: string }) => Promise<Response>) => void;
  };
  if (typeof protocolWithHandle.handle === 'function') {
    protocolWithHandle.handle('gayatri', async (request) => {
      const url = new URL(request.url);
      if (url.hostname !== 'app') return new Response('Not found', { status: 404 });
      if (url.pathname === '/storage-migration.html') {
        return new Response('<!doctype html><html><head><meta charset="utf-8"></head><body></body></html>', {
          headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' },
        });
      }
      if (url.pathname !== '/gayatri.html') return new Response('Not found', { status: 404 });
      try {
        return new Response((await loadGayatriFrontend()).toString('utf8'), {
          headers: { 'content-type': 'text/html; charset=utf-8' },
        });
      } catch {
        return new Response('Gayatri Dudh Sankalen frontend is unavailable', { status: 500 });
      }
    });
    return;
  }

  protocol.registerBufferProtocol('gayatri', (request, callback) => {
    const url = new URL(request.url);
    if (url.hostname !== 'app') {
      callback({ mimeType: 'text/plain', data: Buffer.from('Not found'), statusCode: 404 });
      return;
    }
    if (url.pathname === '/storage-migration.html') {
      callback({ mimeType: 'text/html', data: Buffer.from('<!doctype html><html><head><meta charset="utf-8"></head><body></body></html>') });
      return;
    }
    if (url.pathname !== '/gayatri.html') {
      callback({ mimeType: 'text/plain', data: Buffer.from('Not found'), statusCode: 404 });
      return;
    }
    void loadGayatriFrontend().then((data) => {
      callback({ mimeType: 'text/html', charset: 'utf-8', data });
    }).catch(() => {
      callback({ mimeType: 'text/plain', data: Buffer.from('Gayatri Dudh Sankalen frontend is unavailable'), statusCode: 500 });
    });
  });
}

app.whenReady().then(async () => {
  app.setAppUserModelId('com.dairyflow.desktop');
  installContentSecurityPolicy();
  await openLocalDatabase();
  registerGayatriProtocol();
  try {
    await migrateDevelopmentRateStorage();
  } catch (error) {
    console.warn('Could not import rate settings from the earlier Windows app origin', error);
  }
  await createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) void createWindow();
  });
}).catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error('DairyFlow failed to start', error);
  dialog.showErrorBox('DairyFlow could not start', message);
  app.quit();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin' && !isRateStorageMigrationActive) app.quit();
});

app.on('before-quit', () => {
  localDatabase?.close();
  localDatabase = null;
});
