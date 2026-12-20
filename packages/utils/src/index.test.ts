import { describe, expect, it } from 'vitest';
import {
  billingPeriodForDate,
  dairyDateTimeToUtc,
  dairyLocalDate,
  dairyLocalTime,
  generateReceiptNumber,
  systemLocalDateTime,
  translateText,
} from './index.js';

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
    expect(dairyLocalTime(new Date('2026-09-29T00:00:17.000Z'), 'Asia/Kolkata', true)).toBe(
      '05:30:17',
    );
  });
});

describe('systemLocalDateTime', () => {
  it('formats the device local clock as input-compatible date and time', () => {
    const date = new Date(2026, 9, 10, 5, 6, 59);
    expect(systemLocalDateTime(date)).toEqual({ date: '2026-10-10', time: '05:06' });
  });
});

describe('persistent language dictionary', () => {
  it('translates common operational labels and keeps technical identifiers readable', () => {
    expect(translateText('Search by', 'mr')).toBe('याद्वारे शोधा');
    expect(translateText('Customer number', 'mr')).toBe('ग्राहक क्रमांक');
    expect(translateText('Save and publish rates', 'mr')).toBe('दर जतन करून प्रकाशित करा');
    expect(translateText('FAT / SNF · 9011', 'mr')).toBe('FAT / SNF · 9011');
    expect(translateText('Search by', 'en')).toBe('Search by');
  });

  it('translates the complete mobile sign-in copy, including the intended line break', () => {
    expect(translateText('Your dairy,\nall in sync.', 'mr')).toBe('तुमची डेअरी,\nसर्व व्यवहार एकत्रित.');
    expect(translateText('DAIRY OPERATIONS', 'mr')).toBe('दुग्ध व्यवसाय');
    expect(translateText('e.g. DAIRY-024', 'mr')).toBe('उदा. DAIRY-024');
    expect(translateText('Your dairy membership is checked after sign in.', 'mr')).toBe(
      'प्रवेशानंतर तुमचे डेअरी सदस्यत्व तपासले जाते.',
    );
  });
});
