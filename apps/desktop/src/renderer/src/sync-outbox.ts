import type { SupabaseClient } from '@supabase/supabase-js';
import { processOutbox, type OutboxOperation, type SyncTransport } from '@dairyflow/sync-engine';

export async function syncLocalOutbox(client: SupabaseClient) {
  const transport: SyncTransport = {
    async send(operation: OutboxOperation) {
      if (operation.operationType !== 'CREATE') {
        return { kind: 'CONFLICT', code: 'UNSUPPORTED_OPERATION', message: 'This pending item needs support before it can sync.' };
      }
      if (operation.entityType === 'milk_sale') {
        const { data, error } = await client.rpc('sync_milk_sale', {
          p_operation_id: operation.operationId,
          p_sale: operation.payload,
        });
        if (error) {
          if (['22023', '23503', '23505', '42501'].includes(error.code ?? '')) {
            return { kind: 'CONFLICT', code: error.code ?? 'SERVER_REJECTED', message: 'This sale needs review against the dairy account.' };
          }
          return { kind: 'RETRY', code: 'SERVER_UNAVAILABLE', message: 'Sale sync will retry automatically.' };
        }
        const sale = data as { sale_id?: unknown; status?: unknown } | null;
        if (typeof sale?.sale_id !== 'string' || sale.status !== 'SYNCED') {
          return { kind: 'RETRY', code: 'INVALID_ACK', message: 'The server response was incomplete. Sale sync will retry.' };
        }
        return { kind: 'ACK', serverId: sale.sale_id };
      }
      if (operation.entityType !== 'milk_collection') {
        return { kind: 'CONFLICT', code: 'UNSUPPORTED_ENTITY', message: 'This pending item needs support before it can sync.' };
      }
      const { data, error } = await client.rpc('sync_milk_collection', {
        p_operation_id: operation.operationId,
        p_collection: operation.payload,
      });
      if (error) {
        if (['22023', '23503', '23505', '42501'].includes(error.code ?? '')) {
          const message = error.code === '42501'
            ? 'Dairy membership or device authorization must be checked before this entry can sync.'
            : 'This entry no longer matches the customer, rate chart, or loan setup on the server.';
          return { kind: 'CONFLICT', code: error.code ?? 'SERVER_REJECTED', message };
        }
        return { kind: 'RETRY', code: 'SERVER_UNAVAILABLE', message: 'Sync will retry automatically.' };
      }
      const result = data as { collection_id?: unknown; status?: unknown } | null;
      if (typeof result?.collection_id !== 'string' || result.status !== 'SYNCED') {
        return { kind: 'RETRY', code: 'INVALID_ACK', message: 'The server response was incomplete. Sync will retry.' };
      }
      return { kind: 'ACK', serverId: result.collection_id };
    },
  };

  return processOutbox({ store: window.dairyFlow.outbox, transport, batchSize: 50 });
}
