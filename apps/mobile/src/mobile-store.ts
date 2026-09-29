import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import type { SQLiteDatabase } from 'expo-sqlite';
import { LocalDairyStore, type LocalSqlValue, type LocalSqliteDriver } from '@dairyflow/database/local-store';
import type { DairySession } from '@dairyflow/shared';
import { initializeLocalDatabase } from './local-database';

const deviceIdKey = 'dairyflow.device-id';
let activeStore: LocalDairyStore | null = null;

async function getDeviceId(): Promise<string> {
  const existing = await SecureStore.getItemAsync(deviceIdKey);
  if (existing && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(existing)) return existing;
  const deviceId = Crypto.randomUUID();
  await SecureStore.setItemAsync(deviceIdKey, deviceId, {
    keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
  });
  return deviceId;
}

function driverFor(database: SQLiteDatabase): LocalSqliteDriver {
  return {
    exec(sql) { database.execSync(sql); },
    run(sql, params = []) {
      const result = database.runSync(sql, params as LocalSqlValue[]);
      return { changes: result.changes, lastInsertRowId: result.lastInsertRowId };
    },
    get<T>(sql: string, params: readonly LocalSqlValue[] = []) {
      return database.getFirstSync<T>(sql, params as LocalSqlValue[]) ?? undefined;
    },
    all<T>(sql: string, params: readonly LocalSqlValue[] = []) {
      return database.getAllSync<T>(sql, params as LocalSqlValue[]);
    },
    transaction<T>(work: () => T): T {
      let result: T | undefined;
      let completed = false;
      database.withTransactionSync(() => { result = work(); completed = true; });
      if (!completed) throw new Error('The local transaction did not complete');
      return result as T;
    },
  };
}

export async function activateMobileStore(session: DairySession): Promise<{ deviceId: string; store: LocalDairyStore }> {
  const [database, deviceId] = await Promise.all([initializeLocalDatabase(), getDeviceId()]);
  activeStore = new LocalDairyStore(
    driverFor(database),
    { dairyId: session.dairyId, userId: session.userId, deviceId, role: session.role },
    Crypto.randomUUID,
  );
  activeStore.requeueInterruptedOperations();
  return { deviceId, store: activeStore };
}

export function getMobileStore(): LocalDairyStore {
  if (!activeStore) throw new Error('A verified dairy session is required for local data');
  return activeStore;
}

export function deactivateMobileStore(): void {
  activeStore = null;
}

export async function getMobileDeviceId(): Promise<string> {
  return getDeviceId();
}
