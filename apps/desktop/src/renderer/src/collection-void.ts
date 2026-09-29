import { z } from 'zod';
import type { LoanTransactionSnapshot, LoanSnapshot } from '@dairyflow/database';

const amountSchema = z.union([z.string(), z.number().finite()]).transform(String)
  .refine((value) => /^\d{1,12}(\.\d{1,2})?$/.test(value) && Number(value) > 0);

const serverVoidSchema = z.object({
  collection_id: z.uuid(),
  status: z.literal('VOIDED'),
  voided_at: z.iso.datetime(),
  loan_reversals: z.array(z.object({
    id: z.uuid(), dairy_id: z.uuid(), loan_id: z.uuid(), collection_id: z.uuid().nullable(),
    idempotency_key: z.uuid(), kind: z.literal('REVERSAL'), amount: amountSchema,
    note: z.string().max(500).nullable(), created_by: z.uuid(), created_at: z.iso.datetime(),
  }).strict()).max(100),
  loan_status_updates: z.array(z.object({
    id: z.uuid(), status: z.enum(['ACTIVE', 'COMPLETED', 'PAUSED', 'CANCELLED']), version: z.number().int().positive(),
  }).strict()).max(100),
}).strict();

export interface LocalCollectionVoid {
  collectionId: string;
  voidedAt: string;
  reason: string;
  loanReversals: readonly LoanTransactionSnapshot[];
  loanStatusUpdates: readonly { id: string; status: LoanSnapshot['status']; version: number }[];
}

export function parseCollectionVoidResponse(value: unknown, expectedCollectionId: string, dairyId: string, reason: string): LocalCollectionVoid {
  const parsed = serverVoidSchema.safeParse(value);
  if (!parsed.success || parsed.data.collection_id !== expectedCollectionId) {
    throw new Error('The server did not return a valid confirmation for this collection.');
  }
  if (parsed.data.loan_reversals.some((row) => row.dairy_id !== dairyId || row.collection_id !== expectedCollectionId)) {
    throw new Error('The server returned loan data for a different dairy or collection.');
  }
  return {
    collectionId: parsed.data.collection_id,
    voidedAt: parsed.data.voided_at,
    reason,
    loanReversals: parsed.data.loan_reversals.map((row) => ({
      id: row.id, dairyId: row.dairy_id, loanId: row.loan_id, collectionId: row.collection_id,
      idempotencyKey: row.idempotency_key, kind: row.kind, amount: row.amount,
      note: row.note, createdBy: row.created_by, createdAt: row.created_at,
    })),
    loanStatusUpdates: parsed.data.loan_status_updates,
  };
}
