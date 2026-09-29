import { app, BrowserWindow, dialog, ipcMain, safeStorage, session } from 'electron';
import { readFile, rename, writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { LocalDairyStore, type LocalSqliteDriver } from '@dairyflow/database/local-store';
import { renderDailyReceiptHtml, renderSettlementStatementHtml } from '@dairyflow/printing';
import {
  collectionInputIpcSchema,
  collectionVoidLocalIpcSchema,
  customerSnapshotsSchema,
  dairyContextSchema,
  dairyLookupIpcSchema,
  draftIdIpcSchema,
  draftIpcSchema,
  listCollectionsIpcSchema,
  listLoansIpcSchema,
  loanLedgerIpcSchema,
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

const databaseKeyName = 'dairyflow.database-key';
const defaultPrinterSettings = { dailyReceiptPrinter: null, settlementPrinter: null, silentPrintEnabled: false } as const;
let localDatabase: LocalDatabase | null = null;
let localDatabaseReady = false;
let localDatabaseError: string | null = null;
let activeContext: { dairyId: string; userId: string; role: 'OWNER' | 'MANAGER' | 'OPERATOR' } | null = null;

function trustedSender(url: string): boolean {
  return isTrustedRendererUrl(url, join(__dirname, '../renderer/index.html'), process.env.ELECTRON_RENDERER_URL);
}

function assertTrustedSender(url: string): void {
  if (!trustedSender(url)) throw new Error('Untrusted IPC sender');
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
  const migration = `${String(version).padStart(3, '0')}_${version === 1 ? 'local_first' : 'operational'}.sql`;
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
    for (let version = currentMigration.version + 1; version <= 2; version += 1) {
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
  localStore().upsertCustomers(customerSnapshotsSchema.parse(input));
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

ipcMain.handle('dairyflow:local:customers:search', (event, input: unknown) => {
  assertTrustedSender(event.senderFrame?.url ?? '');
  const request = searchCustomersIpcSchema.parse(input);
  return localStore().searchCustomers(request.query, request.limit);
});

ipcMain.handle('dairyflow:local:customers:list', (event) => {
  assertTrustedSender(event.senderFrame?.url ?? '');
  return localStore().listCustomers();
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
  return localStore().listRecentCollections(request.limit, request.offset);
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
    ? { width: 50_800, height: 50_800 }
    : { width: 148_000, height: 210_000 };
  const label = document === 'RECEIPT' ? '2 × 2 inch receipt test' : 'A5 settlement test page';
  const html = `<!doctype html><html><head><meta charset="utf-8"><style>@page{size:${document === 'RECEIPT' ? '2in 2in' : '148mm 210mm'};margin:4mm}*{box-sizing:border-box}body{font:12px Arial,sans-serif;color:#111;text-align:center;padding:12px}h1{font-size:16px;margin:10px 0}p{margin:4px}</style></head><body><h1>DairyFlow</h1><p>${label}</p><p>Printer setup check</p></body></html>`;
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
        pageSize: { width: 50_800, height: 50_800 },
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
  return exportPdf(renderDailyReceiptHtml(model), filename, { width: 2, height: 2 });
});

ipcMain.handle('dairyflow:print:settlement', async (event, input: unknown) => {
  assertTrustedSender(event.senderFrame?.url ?? '');
  const model = settlementStatementPrintIpcSchema.parse(input);
  const printWindow = createPrintWindow();
  try {
    await printWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(renderSettlementStatementHtml(model))}`);
    const configuredPrinter = await printerOptions('A5');
    return await new Promise<boolean>((resolve) => {
      printWindow.webContents.print({
        ...configuredPrinter, printBackground: true, pageSize: { width: 148_000, height: 210_000 }, margins: { marginType: 'none' },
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
  return exportPdf(renderSettlementStatementHtml(model), filename, 'A5');
});

function createPrintWindow(): BrowserWindow {
  return new BrowserWindow({
    show: false,
    width: 900,
    height: 1100,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true },
  });
}

async function exportPdf(html: string, filename: string, pageSize: 'A5' | { width: number; height: number }): Promise<'SAVED' | 'CANCELLED' | 'FAILED'> {
  const printWindow = createPrintWindow();
  try {
    await printWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
    const choice = await dialog.showSaveDialog({
      defaultPath: join(app.getPath('documents'), filename),
      filters: [{ name: 'PDF document', extensions: ['pdf'] }],
    });
    if (choice.canceled || !choice.filePath) return 'CANCELLED';
    const pdf = await printWindow.webContents.printToPDF({
      pageSize, printBackground: true, preferCSSPageSize: true, margins: { marginType: 'none' },
    });
    await writeFile(choice.filePath, pdf);
    return 'SAVED';
  } catch {
    return 'FAILED';
  } finally {
    if (!printWindow.isDestroyed()) printWindow.close();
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
  const result = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({ dairyCode }),
    signal: AbortSignal.timeout(8000),
  });
  const body: unknown = await result.json().catch(() => null);
  if (!result.ok) {
    const message = body && typeof body === 'object' && 'error' in body && typeof body.error === 'string'
      ? body.error
      : 'Unable to verify this dairy code';
    throw new Error(message);
  }
  return z.object({ dairyId: z.uuid(), dairyName: z.string().min(1).max(120) }).parse(body);
});

function installContentSecurityPolicy(): void {
  const configuredOrigins = [process.env.VITE_SUPABASE_URL, process.env.VITE_CLOUDFLARE_API_BASE_URL]
    .flatMap((value) => {
      if (!value) return [];
      try {
        const url = new URL(value);
        return url.protocol === 'https:' ? [url.origin] : [];
      } catch {
        return [];
      }
    });
  const development = Boolean(process.env.ELECTRON_RENDERER_URL);
  const developmentSources = development ? " 'unsafe-eval' http://localhost:* ws://localhost:*" : '';
  const policy = [
    "default-src 'self'",
    "script-src 'self'" + developmentSources,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    `connect-src 'self' ${configuredOrigins.join(' ')}${development ? ' http://localhost:* ws://localhost:*' : ''}`,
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
    title: 'DairyFlow',
    webPreferences: {
      preload: join(__dirname, '../preload/index.mjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
    },
  });
  window.webContents.on('will-navigate', (event, url) => {
    if (!trustedSender(url)) event.preventDefault();
  });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  if (process.env.ELECTRON_RENDERER_URL) await window.loadURL(process.env.ELECTRON_RENDERER_URL);
  else await window.loadFile(join(__dirname, '../renderer/index.html'));
}

app.whenReady().then(async () => {
  app.setAppUserModelId('com.dairyflow.desktop');
  installContentSecurityPolicy();
  await openLocalDatabase();
  await createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) void createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', () => {
  localDatabase?.close();
  localDatabase = null;
});
