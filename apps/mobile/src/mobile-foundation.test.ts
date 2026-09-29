import { describe, expect, it } from 'vitest';
import { dairyLocalDate } from '@dairyflow/utils';

describe('mobile shared timezone behavior', () => {
  it('uses the dairy timezone even when the device is set to a different zone', () => {
    expect(dairyLocalDate(new Date('2026-09-28T20:00:00.000Z'), 'Asia/Kolkata')).toBe('2026-09-29');
  });
});
