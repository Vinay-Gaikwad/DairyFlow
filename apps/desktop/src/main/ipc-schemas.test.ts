import { describe, expect, it } from 'vitest';
import {
  dairyLookupIpcSchema,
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
});
