import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const migration = readFileSync(new URL('../../../supabase/migrations/202609290007_restrict_financial_table_writes.sql', import.meta.url), 'utf8');

describe('financial table write privileges', () => {
  it('keeps financial table mutations behind the audited RPCs', () => {
    for (const policy of [
      'periods_manager_insert', 'bills_manager_insert', 'bills_manager_update',
      'bill_items_manager_insert', 'payments_manager_insert', 'loans_manager_insert',
      'loans_manager_update', 'loan_transactions_manager_insert',
    ]) {
      expect(migration).toMatch(new RegExp(`drop policy if exists ${policy}\\b`, 'i'));
    }
    expect(migration).toMatch(/revoke all[\s\S]*from public, anon, authenticated/i);
    expect(migration).toMatch(/grant select[\s\S]*to authenticated/i);
  });
});
