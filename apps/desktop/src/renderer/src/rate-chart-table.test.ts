import { describe, expect, it } from 'vitest';
import { parseRateChartTableRows } from './rate-chart-table.js';

describe('structured rate chart rows', () => {
  it('converts FAT columns into the published entry shape and ignores a blank trailing row', () => {
    expect(parseRateChartTableRows('FAT', [
      { fat: '3.5', snf: '', rate: '32.125' },
      { fat: '', snf: '', rate: '' },
    ])).toEqual([{ fat: '3.5', snf: null, rate: '32.125' }]);
  });

  it('maps SNF and combined FAT/SNF columns to their correct measurements', () => {
    expect(parseRateChartTableRows('SNF', [{ fat: '', snf: '8.5', rate: '30.5' }])).toEqual([
      { fat: null, snf: '8.5', rate: '30.5' },
    ]);
    expect(parseRateChartTableRows('FAT_SNF', [{ fat: '3.5', snf: '8.5', rate: '40.75' }])).toEqual([
      { fat: '3.5', snf: '8.5', rate: '40.75' },
    ]);
  });

  it('requires at least one completed row and rejects repeated measurement rows', () => {
    expect(() => parseRateChartTableRows('FAT', [{ fat: '', snf: '', rate: '' }])).toThrow('Add at least one rate row');
    expect(() => parseRateChartTableRows('FAT', [
      { fat: '3.5', snf: '', rate: '32' },
      { fat: '3.5', snf: '', rate: '33' },
    ])).toThrow('repeats a FAT/SNF combination');
  });
});
