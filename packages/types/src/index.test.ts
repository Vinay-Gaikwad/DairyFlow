import { describe, expect, it } from 'vitest';
import type { SyncStatus } from './index.js';

describe('shared sync vocabulary', () => {
  it('includes a pending state for local-first operations', () => {
    const state: SyncStatus = 'PENDING';
    expect(state).toBe('PENDING');
  });
});
