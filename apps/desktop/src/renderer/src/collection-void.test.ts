import { describe, expect, it } from 'vitest';
import { parseCollectionVoidResponse } from './collection-void.js';

const dairyId = '00000000-0000-4000-8000-000000000001';
const collectionId = '00000000-0000-4000-8000-000000000002';
const loanId = '00000000-0000-4000-8000-000000000003';
const actorId = '00000000-0000-4000-8000-000000000004';

describe('collection void response', () => {
  it('validates and converts server loan reversals for the local ledger', () => {
    const result = parseCollectionVoidResponse({
      collection_id: collectionId, status: 'VOIDED', voided_at: '2026-09-29T10:00:00.000Z',
      loan_reversals: [{
        id: '00000000-0000-4000-8000-000000000005', dairy_id: dairyId, loan_id: loanId,
        collection_id: collectionId, idempotency_key: '00000000-0000-4000-8000-000000000006',
        kind: 'REVERSAL', amount: 25, note: 'Collection voided: duplicate', created_by: actorId,
        created_at: '2026-09-29T10:00:00.000Z',
      }],
      loan_status_updates: [{ id: loanId, status: 'ACTIVE', version: 3 }],
    }, collectionId, dairyId, 'duplicate');

    expect(result.loanReversals[0]).toMatchObject({ dairyId, loanId, collectionId, kind: 'REVERSAL', amount: '25' });
    expect(result.loanStatusUpdates).toEqual([{ id: loanId, status: 'ACTIVE', version: 3 }]);
  });

  it('rejects an unrelated collection or cross-dairy reversal', () => {
    const response = { collection_id: collectionId, status: 'VOIDED', voided_at: '2026-09-29T10:00:00.000Z', loan_reversals: [], loan_status_updates: [] };
    expect(() => parseCollectionVoidResponse(response, loanId, dairyId, 'duplicate')).toThrow(/valid confirmation/);
    expect(() => parseCollectionVoidResponse({
      ...response,
      loan_reversals: [{
        id: '00000000-0000-4000-8000-000000000005', dairy_id: loanId, loan_id: loanId,
        collection_id: collectionId, idempotency_key: '00000000-0000-4000-8000-000000000006',
        kind: 'REVERSAL', amount: '25.00', note: null, created_by: actorId, created_at: '2026-09-29T10:00:00.000Z',
      }],
    }, collectionId, dairyId, 'duplicate')).toThrow(/different dairy/);
  });
});
