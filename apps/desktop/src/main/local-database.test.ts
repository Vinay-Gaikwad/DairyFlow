import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openEncryptedDatabase } from './local-database.js';

const temporaryDirectories: string[] = [];

afterEach(async () => {
  const safeRoot = resolve(tmpdir()) + sep;
  for (const directory of temporaryDirectories.splice(0)) {
    const target = resolve(directory);
    if (!target.startsWith(safeRoot)) throw new Error('Refusing to clean outside the temp directory');
    await rm(target, { recursive: true, force: true });
  }
});

async function newDatabasePath(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'dairyflow-sqlcipher-'));
  temporaryDirectories.push(directory);
  return join(directory, 'test.sqlite');
}

describe('encrypted local database', () => {
  it('encrypts pages and can reopen with the stored key', async () => {
    const path = await newDatabasePath();
    const key = '1'.repeat(64);
    const database = openEncryptedDatabase(path, key);
    database.exec('CREATE TABLE sample (value TEXT NOT NULL); INSERT INTO sample VALUES (\'private\');');
    database.close();

    const header = await readFile(path);
    expect(header.subarray(0, 16).toString('utf8')).not.toBe('SQLite format 3');

    const reopened = openEncryptedDatabase(path, key);
    expect(reopened.prepare('SELECT value FROM sample').get()).toEqual({ value: 'private' });
    reopened.close();
  });

  it('rejects an incorrect key and malformed keys', async () => {
    const path = await newDatabasePath();
    const database = openEncryptedDatabase(path, '2'.repeat(64));
    database.exec('CREATE TABLE sample (value TEXT NOT NULL);');
    database.close();

    expect(() => openEncryptedDatabase(path, '3'.repeat(64))).toThrow('could not be opened');
    expect(() => openEncryptedDatabase(path, 'not-a-key')).toThrow('key is invalid');
  });
});
