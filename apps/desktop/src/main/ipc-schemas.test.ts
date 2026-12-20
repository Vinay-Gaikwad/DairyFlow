import { describe, expect, it } from 'vitest';
import {
  dairyLookupIpcSchema,
  collectionVoidLocalIpcSchema,
  secureStorageReadSchema,
  secureStorageWriteSchema,
  customerSnapshotsSchema,
  rateChartSnapshotsSchema,
} from './ipc-schemas.js';

describe('Electron IPC schemas', () => {
  it('accepts only a bounded dairy code lookup command', () => {
    expect(dairyLookupIpcSchema.parse({ dairyCode: ' dairy-024 ' })).toEqual({
      dairyCode: 'DAIRY-024',
    });
    expect(
      dairyLookupIpcSchema.safeParse({ dairyCode: 'DAIRY-024', sql: 'select *' }).success,
    ).toBe(false);
  });

  it('limits secure storage to session/context keys and bounded values', () => {
    expect(secureStorageReadSchema.safeParse({ key: 'sb-project-auth-token' }).success).toBe(true);
    expect(secureStorageReadSchema.safeParse({ key: 'arbitrary-file-path' }).success).toBe(false);
    expect(
      secureStorageWriteSchema.safeParse({
        key: 'dairyflow.active-context',
        value: 'x'.repeat(12_001),
      }).success,
    ).toBe(false);
  });

  it('accepts only server-confirmed collection void snapshots', () => {
    const request = {
      collectionId: '00000000-0000-4000-8000-000000000001',
      voidedAt: '2026-09-29T10:00:00.000Z',
      reason: 'duplicate entry',
      loanReversals: [],
      loanStatusUpdates: [],
    };
    expect(collectionVoidLocalIpcSchema.safeParse(request).success).toBe(true);
    expect(collectionVoidLocalIpcSchema.safeParse({ ...request, role: 'OWNER' }).success).toBe(
      false,
    );
    expect(collectionVoidLocalIpcSchema.safeParse({ ...request, reason: 'x' }).success).toBe(false);
  });

  it('accepts Supabase timestamps with explicit timezone offsets for customer snapshots', () => {
    const customer = {
      id: '00000000-0000-4000-8000-000000000001',
      dairyId: '00000000-0000-4000-8000-000000000002',
      customerCode: '001',
      name: 'Test customer',
      mobile: null,
      address: null,
      milkType: 'COW',
      joiningDate: '2026-10-02',
      active: true,
      version: 1,
      updatedAt: '2026-10-02T02:29:12.560+00:00',
    };

    expect(customerSnapshotsSchema.safeParse([customer]).success).toBe(true);
    expect(
      customerSnapshotsSchema.safeParse([{ ...customer, updatedAt: '2026-10-02T02:29:12.560' }])
        .success,
    ).toBe(false);
  });

  it('passes rate chart rows above the previous IPC ceiling to local storage', () => {
    const version = {
      id: '00000000-0000-4000-8000-000000000001',
      dairyId: '00000000-0000-4000-8000-000000000002',
      chartId: '00000000-0000-4000-8000-000000000003',
      chartName: 'Cow FAT',
      version: 1,
      basis: 'FAT',
      milkType: 'COW',
      effectiveFrom: '2026-10-02T02:29:12.560+00:00',
      effectiveUntil: null,
      active: true,
      entries: Array.from({ length: 5_001 }, () => ({ fat: '3.5', snf: null, rate: '30.00' })),
    };
    expect(rateChartSnapshotsSchema.safeParse([version]).success).toBe(true);
  });
});
