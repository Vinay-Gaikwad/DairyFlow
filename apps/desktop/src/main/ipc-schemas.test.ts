import { describe, expect, it } from 'vitest';
import {
  dairyLookupIpcSchema,
  collectionVoidLocalIpcSchema,
  secureStorageReadSchema,
  secureStorageWriteSchema,
} from './ipc-schemas.js';

describe('Electron IPC schemas', () => {
  it('accepts only a bounded dairy code lookup command', () => {
    expect(dairyLookupIpcSchema.parse({ dairyCode: ' dairy-024 ' })).toEqual({ dairyCode: 'DAIRY-024' });
    expect(dairyLookupIpcSchema.safeParse({ dairyCode: 'DAIRY-024', sql: 'select *' }).success).toBe(false);
  });

  it('limits secure storage to session/context keys and bounded values', () => {
    expect(secureStorageReadSchema.safeParse({ key: 'sb-project-auth-token' }).success).toBe(true);
    expect(secureStorageReadSchema.safeParse({ key: 'arbitrary-file-path' }).success).toBe(false);
    expect(secureStorageWriteSchema.safeParse({ key: 'dairyflow.active-context', value: 'x'.repeat(12_001) }).success).toBe(false);
  });

  it('accepts only server-confirmed collection void snapshots', () => {
    const request = {
      collectionId: '00000000-0000-4000-8000-000000000001',
      voidedAt: '2026-09-29T10:00:00.000Z', reason: 'duplicate entry',
      loanReversals: [], loanStatusUpdates: [],
    };
    expect(collectionVoidLocalIpcSchema.safeParse(request).success).toBe(true);
    expect(collectionVoidLocalIpcSchema.safeParse({ ...request, role: 'OWNER' }).success).toBe(false);
    expect(collectionVoidLocalIpcSchema.safeParse({ ...request, reason: 'x' }).success).toBe(false);
  });
});
