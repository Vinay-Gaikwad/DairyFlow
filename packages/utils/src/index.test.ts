import { describe, expect, it } from 'vitest';
import { billingPeriodForDate, dairyDateTimeToUtc, dairyLocalDate, dairyLocalTime, generateReceiptNumber } from './index.js';

describe('generateReceiptNumber', () => {
  it('uses tenant-safe device identity and a local sequence without querying server maxima', () => {
    const first = generateReceiptNumber({
      date: '2026-09-29',
      deviceId: '00000000-0000-4000-8000-000000000001',
      sequence: 1,
    });
    const second = generateReceiptNumber({
      date: '2026-09-29',
      deviceId: '00000000-0000-4000-8000-000000000002',
      sequence: 1,
    });
    expect(first).not.toBe(second);
    expect(first).toContain('00000000-0000-4000-8000-000000000001');
  });
});

describe('billingPeriodForDate', () => {
  it('generates the configured third period through month end', () => {
    expect(billingPeriodForDate('2026-02-27')).toEqual({
      startsOn: '2026-02-21',
      endsOn: '2026-02-28',
    });
  });
});

describe('dairyLocalDate', () => {
  it('formats an instant in the dairy timezone as an ISO date', () => {
    expect(dairyLocalDate(new Date('2026-09-28T20:00:00.000Z'))).toBe('2026-09-29');
  });
});

describe('dairyDateTimeToUtc', () => {
  it('converts the dairy wall clock using its timezone', () => {
    expect(dairyDateTimeToUtc('2026-10-01', '00:00')).toBe('2026-09-30T18:30:00.000Z');
  });
});

describe('dairyLocalTime', () => {
  it('formats an instant in the dairy timezone', () => {
    expect(dairyLocalTime(new Date('2026-09-29T00:00:00.000Z'))).toBe('05:30');
  });
});
