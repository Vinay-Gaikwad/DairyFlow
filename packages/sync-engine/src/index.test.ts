import { describe, expect, it } from 'vitest';
import { processOutbox, retryDelayMs, type OutboxOperation, type OutboxStore } from './index.js';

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

  it('uses bounded exponential retry delays with jitter', () => {
    expect(retryDelayMs(1, () => 0, 10_000)).toBe(750);
    expect(retryDelayMs(4, () => 1, 10_000)).toBe(10_000);
    expect(retryDelayMs(50, () => 0.5, 10_000)).toBe(10_000);
  });

  it('isolates acknowledgements, permanent conflicts, and temporary failures in one batch', async () => {
    const operations = [
      operation,
      { ...operation, operationId: '00000000-0000-4000-8000-000000000011' },
      { ...operation, operationId: '00000000-0000-4000-8000-000000000012' },
    ];
    const outcomes: string[] = [];
    const store: OutboxStore = {
      async claimBatch() { return operations; },
      async markSynced(id) { outcomes.push(`ACK:${id}`); },
      async markConflict(id) { outcomes.push(`CONFLICT:${id}`); },
      async scheduleRetry(id, _code, _message, retryAt) { outcomes.push(`RETRY:${id}:${retryAt}`); },
    };
    const result = await processOutbox({
      store,
      transport: {
        async send(value) {
          if (value.operationId === operations[0]!.operationId) return { kind: 'ACK', serverId: value.entityId };
          if (value.operationId === operations[1]!.operationId) return { kind: 'CONFLICT', code: 'INVALID', message: 'needs review' };
          throw new Error('transport detail must not be persisted');
        },
      },
      now: () => new Date('2026-09-29T00:00:00.000Z'),
      random: () => 0.5,
    });

    expect(result).toEqual({ synced: 1, conflicts: 1, retrying: 1 });
    expect(outcomes).toEqual([
      `ACK:${operations[0]!.operationId}`,
      `CONFLICT:${operations[1]!.operationId}`,
      `RETRY:${operations[2]!.operationId}:2026-09-29T00:00:01.000Z`,
    ]);
  });
});
