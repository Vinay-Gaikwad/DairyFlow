import Database, { type Database as SqlCipherDatabase } from 'better-sqlite3-multiple-ciphers';

export type LocalDatabase = SqlCipherDatabase;

export function openEncryptedDatabase(path: string, key: string): LocalDatabase {
  if (!/^[0-9a-f]{64}$/i.test(key)) {
    throw new Error('The local database key is invalid');
  }

  const database = new Database(path);
  try {
    database.pragma("cipher = 'sqlcipher'");
    database.pragma('legacy = 4');
    database.pragma(`key = '${key}'`);
    database.pragma('foreign_keys = ON');
    database.pragma('journal_mode = WAL');
    database.prepare('SELECT count(*) AS count FROM sqlite_master').get();
    return database;
  } catch {
    database.close();
    throw new Error('The encrypted local database could not be opened');
  }
}
