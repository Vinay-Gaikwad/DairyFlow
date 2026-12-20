import { Asset } from 'expo-asset';
import * as Crypto from 'expo-crypto';
import { File } from 'expo-file-system';
import * as SecureStore from 'expo-secure-store';
import { openDatabaseAsync, type SQLiteDatabase } from 'expo-sqlite';
import localSchemaAsset from '../../../packages/database/sqlite/001_local_first.sql';
import operationalSchemaAsset from '../../../packages/database/sqlite/002_operational.sql';
import operationalSchemaV3Asset from '../../../packages/database/sqlite/003_operational.sql';
import operationalSchemaV4Asset from '../../../packages/database/sqlite/004_local_loan_transaction_collection_reference.sql';
import operationalSchemaV5Asset from '../../../packages/database/sqlite/005_milk_sales.sql';

const databaseName = 'dairyflow.sqlite';
const databaseKeyName = 'dairyflow.database-key';
let databasePromise: Promise<SQLiteDatabase> | null = null;

async function readOrCreateDatabaseKey(): Promise<string> {
  const existing = await SecureStore.getItemAsync(databaseKeyName);
  if (existing) {
    if (!/^[0-9a-f]{64}$/i.test(existing)) throw new Error('The secure database key is invalid');
    return existing;
  }

  const bytes = await Crypto.getRandomBytesAsync(32);
  const key = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  await SecureStore.setItemAsync(databaseKeyName, key, {
    keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
  });
  return key;
}

async function readLocalSchema(assetId: number): Promise<string> {
  const asset = Asset.fromModule(assetId);
  await asset.downloadAsync();
  if (!asset.localUri) throw new Error('The local database schema is unavailable');
  return new File(asset.localUri).text();
}

async function openAndMigrateDatabase(): Promise<SQLiteDatabase> {
  const key = await readOrCreateDatabaseKey();
  const database = await openDatabaseAsync(databaseName);
  try {
    await database.execAsync('PRAGMA cipher_compatibility = 4;');
    await database.execAsync(`PRAGMA key = '${key}';`);
    await database.execAsync('PRAGMA foreign_keys = ON;');
    await database.getFirstAsync('SELECT count(*) AS count FROM sqlite_master');

    const migrationTable = await database.getFirstAsync<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'",
    );
    if (!migrationTable) {
      await database.execAsync(await readLocalSchema(localSchemaAsset));
      await database.runAsync(
        'INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)',
        1,
        new Date().toISOString(),
      );
    }
    const currentMigration = await database.getFirstAsync<{ version: number }>(
      'SELECT COALESCE(MAX(version), 0) AS version FROM schema_migrations',
    );
    for (let version = (currentMigration?.version ?? 0) + 1; version <= 5; version += 1) {
      const schemaAsset = version === 1 ? localSchemaAsset
        : version === 2 ? operationalSchemaAsset
          : version === 3 ? operationalSchemaV3Asset
            : version === 4 ? operationalSchemaV4Asset
              : operationalSchemaV5Asset;
      await database.execAsync(await readLocalSchema(schemaAsset));
      await database.runAsync(
        'INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)',
        version,
        new Date().toISOString(),
      );
    }
    return database;
  } catch {
    await database.closeAsync();
    throw new Error('The encrypted local database could not be opened');
  }
}

export function initializeLocalDatabase(): Promise<SQLiteDatabase> {
  if (!databasePromise) {
    databasePromise = openAndMigrateDatabase().catch((error: unknown) => {
      databasePromise = null;
      throw error;
    });
  }
  return databasePromise;
}
