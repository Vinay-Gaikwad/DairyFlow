import type { SyncStatus, UUID } from '@dairyflow/types';

export interface OutboxOperation {
  operationId: UUID;
  dairyId: UUID;
  deviceId: UUID;
  entityType: string;
  entityId: UUID;
  operationType: string;
  schemaVersion: number;
  payload: unknown;
  payloadHash: string;
  attemptCount: number;
  createdAt: string;
}

export type SyncResult =
  | { kind: 'ACK'; serverId: UUID; serverVersion?: number }
  | { kind: 'CONFLICT'; code: string; message: string }
  | { kind: 'RETRY'; code: string; message: string };

export interface OutboxStore {
  claimBatch(limit: number): Promise<readonly OutboxOperation[]>;
  markSynced(operationId: UUID, serverId: UUID, serverVersion?: number): Promise<void>;
  markConflict(operationId: UUID, code: string, message: string): Promise<void>;
  scheduleRetry(operationId: UUID, code: string, message: string, retryAt: string): Promise<void>;
}

export interface SyncTransport {
  send(operation: OutboxOperation): Promise<SyncResult>;
}

export interface ProcessSyncOptions {
  store: OutboxStore;
  transport: SyncTransport;
  batchSize?: number;
  now?: () => Date;
  random?: () => number;
  maxBackoffMs?: number;
}

export interface ProcessSyncSummary {
  synced: number;
  conflicts: number;
  retrying: number;
}

export function retryDelayMs(attemptCount: number, random = Math.random, maxMs = 15 * 60_000): number {
  const exponent = Math.max(0, Math.min(attemptCount - 1, 12));
  const base = Math.min(1_000 * 2 ** exponent, maxMs);
  return Math.min(maxMs, Math.floor(base * (0.75 + random() * 0.5)));
}

export async function processOutbox(options: ProcessSyncOptions): Promise<ProcessSyncSummary> {
  const operations = await options.store.claimBatch(options.batchSize ?? 50);
  const now = options.now ?? (() => new Date());
  const random = options.random ?? Math.random;
  const maxBackoffMs = options.maxBackoffMs ?? 15 * 60_000;
  const summary: ProcessSyncSummary = { synced: 0, conflicts: 0, retrying: 0 };

  for (const operation of operations) {
    try {
      const result = await options.transport.send(operation);
      if (result.kind === 'ACK') {
        await options.store.markSynced(operation.operationId, result.serverId, result.serverVersion);
        summary.synced += 1;
      } else if (result.kind === 'CONFLICT') {
        await options.store.markConflict(operation.operationId, result.code, result.message);
        summary.conflicts += 1;
      } else {
        const retryAt = new Date(now().getTime() + retryDelayMs(operation.attemptCount + 1, random, maxBackoffMs));
        await options.store.scheduleRetry(operation.operationId, result.code, result.message, retryAt.toISOString());
        summary.retrying += 1;
      }
    } catch {
      const retryAt = new Date(now().getTime() + retryDelayMs(operation.attemptCount + 1, random, maxBackoffMs));
      await options.store.scheduleRetry(operation.operationId, 'NETWORK_ERROR', 'Sync will retry automatically', retryAt.toISOString());
      summary.retrying += 1;
    }
  }

  return summary;
}

export function recordSyncStatus(status: SyncStatus): SyncStatus {
  return status;
}
