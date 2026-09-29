import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';

const databases: DatabaseSync[] = [];

function createDatabase(): DatabaseSync {
  const database = new DatabaseSync(':memory:');
  const migration = readFileSync(new URL('../sqlite/001_local_first.sql', import.meta.url), 'utf8');
  database.exec(migration);
  database.exec(readFileSync(new URL('../sqlite/002_operational.sql', import.meta.url), 'utf8'));
  databases.push(database);
  return database;
}

afterEach(() => {
  for (const database of databases.splice(0)) database.close();
});

describe('local SQLite schema', () => {
  it('enforces customer-code uniqueness within one dairy only', () => {
    const database = createDatabase();
    const insert = database.prepare(`
      INSERT INTO local_customers (id, dairy_id, customer_code, name, milk_type, updated_at)
      VALUES (?, ?, ?, ?, 'COW', '2026-09-29T00:00:00.000Z')
    `);
    insert.run('customer-1', 'dairy-a', '001', 'A customer');
    insert.run('customer-2', 'dairy-b', '001', 'B customer');

    expect(() => insert.run('customer-3', 'dairy-a', '001', 'Duplicate')).toThrow();
    const count = database.prepare('SELECT COUNT(*) AS count FROM local_customers').get() as { count: number };
    expect(count.count).toBe(2);
  });

  it('creates separate transactional receipt sequence scopes per device', () => {
    const database = createDatabase();
    const insert = database.prepare(`
      INSERT INTO receipt_sequences (dairy_id, device_id, collection_date, next_value)
      VALUES (?, ?, ?, ?)
    `);
    insert.run('dairy-a', 'device-a', '2026-09-29', 1);
    insert.run('dairy-a', 'device-b', '2026-09-29', 1);
    const count = database.prepare('SELECT COUNT(*) AS count FROM receipt_sequences').get() as { count: number };
    expect(count.count).toBe(2);
  });

  it('retains multiple historical versions of an active rate chart', () => {
    const database = createDatabase();
    database.prepare(`
      INSERT INTO local_rate_chart_versions
        (id, dairy_id, rate_chart_id, chart_name, version, basis, milk_type, effective_from, entries_json, active)
      VALUES (?, ?, ?, ?, 1, 'FAT', 'COW', '2026-09-29T00:00:00.000Z', '[]', 1)
    `).run('version-a', 'dairy-a', 'chart-a', 'Cow rates');
    database.prepare(`
      INSERT INTO local_rate_chart_versions
        (id, dairy_id, rate_chart_id, chart_name, version, basis, milk_type, effective_from, entries_json, active)
      VALUES (?, ?, ?, ?, 2, 'FAT', 'COW', '2026-09-29T00:00:00.000Z', '[]', 1)
    `).run('version-b', 'dairy-a', 'chart-a', 'Cow rates');
    database.prepare(`
      INSERT INTO local_rate_chart_versions
        (id, dairy_id, rate_chart_id, chart_name, version, basis, milk_type, effective_from, entries_json, active)
      VALUES (?, ?, ?, ?, 1, 'FAT', 'COW', '2026-09-29T00:00:00.000Z', '[]', 1)
    `).run('version-c', 'dairy-b', 'chart-c', 'Other dairy cow rates');
    expect(database.prepare('SELECT COUNT(*) AS count FROM local_rate_chart_versions WHERE dairy_id = ? AND active = 1').get('dairy-a')).toEqual({ count: 2 });
  });
});
