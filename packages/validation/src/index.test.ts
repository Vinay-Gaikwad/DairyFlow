import { describe, expect, it } from 'vitest';
import { collectionDraftSchema, parseRateChartEntriesCsv } from './index.js';

describe('collectionDraftSchema', () => {
  it('rejects zero quantity at the shared command boundary', () => {
    const parsed = collectionDraftSchema.safeParse({
      customerId: '00000000-0000-4000-8000-000000000001',
      collectionDate: '2026-09-29',
      collectionTime: '06:10',
      shift: 'MORNING',
      milkType: 'COW',
      quantityLiters: '0',
      fat: '3.5',
      snf: null,
      clr: null,
      bonus: '0',
      reduction: '0',
      loanRecovery: '0',
      otherAdjustment: '0',
    });
    expect(parsed.success).toBe(false);
  });
});

describe('parseRateChartEntriesCsv', () => {
  it('parses point rates for each chart basis and rejects duplicate measurements', () => {
    expect(parseRateChartEntriesCsv('FAT', 'FAT,RATE\n3.50,30.25')).toEqual([
      { fat: '3.50', snf: null, rate: '30.25' },
    ]);
    expect(parseRateChartEntriesCsv('SNF', '8.5,28')).toEqual([
      { fat: null, snf: '8.5', rate: '28' },
    ]);
    expect(parseRateChartEntriesCsv('FAT_SNF', 'FAT,SNF,RATE\n3.5,8.5,31.2')).toEqual([
      { fat: '3.5', snf: '8.5', rate: '31.2' },
    ]);
    expect(() => parseRateChartEntriesCsv('FAT', '3.5,30\n3.50,31')).toThrow('repeats');
  });
});
