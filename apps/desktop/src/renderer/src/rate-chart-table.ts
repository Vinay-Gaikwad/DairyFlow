import { parseRateChartEntriesCsv } from '@dairyflow/validation';
import type { RateBasis, RateChartEntry } from '@dairyflow/types';

export interface RateEntryDraft {
  fat: string;
  snf: string;
  rate: string;
}

export function parseRateChartTableRows(basis: RateBasis, rows: readonly RateEntryDraft[]): RateChartEntry[] {
  const header = basis === 'FAT' ? 'FAT,RATE' : basis === 'SNF' ? 'SNF,RATE' : 'FAT,SNF,RATE';
  const lines = rows.map((row) => basis === 'FAT'
    ? [row.fat, row.rate]
    : basis === 'SNF'
      ? [row.snf, row.rate]
      : [row.fat, row.snf, row.rate])
    .filter((values) => values.some((value) => value.trim().length > 0))
    .map((values) => values.join(','));
  if (!lines.length) throw new Error('Add at least one rate row.');
  try {
    return parseRateChartEntriesCsv(basis, [header, ...lines].join('\n'));
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    throw new Error(error.message.replace(/CSV header|CSV row/gi, 'table row'));
  }
}
