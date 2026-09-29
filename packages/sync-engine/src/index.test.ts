import { describe, expect, it } from 'vitest';
import { processOutbox, type OutboxOperation, type OutboxStore } from './index.js';

const operation: OutboxOperation = {
  operationId: '00000000-0000-4000-8000-000000000001',
  dairyId: '00000000-0000-4000-8000-000000000002',
  deviceId: '00000000-0000-4000-8000-000000000003',
  entityType: 'milk_collection',
  entityId: '00000000-0000-4000-8000-000000000004',
  operationType: 'CREATE',
  schemaVersion: 1,
  payload: { amount: '12.00' },
  payloadHash: 'hash',
  attemptCount: 0,
  createdAt: '2026-09-29T00:00:00.000Z',
};

function makeStore(): OutboxStore & { synced: number; retries: number } {
  return {
    synced: 0,
    retries: 0,
    async claimBatch() { return [operation]; },
    async markSynced() { this.synced += 1; },
    async markConflict() {},
    async scheduleRetry() { this.retries += 1; },
  };
}

describe('processOutbox', () => {
  it('retries a duplicate-safe transport response without dropping the operation', async () => {
    const store = makeStore();
    const result = await processOutbox({
      store,
      transport: { async send() { return { kind: 'RETRY', code: 'TEMPORARY', message: 'retry' }; } },
      now: () => new Date('2026-09-29T00:00:00.000Z'),
      random: () => 0.5,
    });
    expect(result.retrying).toBe(1);
    expect(store.retries).toBe(1);
  });
});
