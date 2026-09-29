import Decimal from 'decimal.js';
import type {
  CollectionAmounts,
  CollectionAmountsInput,
  RateChartVersion,
} from '@dairyflow/types';

Decimal.set({ precision: 28, rounding: Decimal.ROUND_HALF_UP });

export class DomainValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DomainValidationError';
  }
}

function decimal(value: string, field: string): Decimal {
  try {
    const parsed = new Decimal(value);
    if (!parsed.isFinite()) throw new Error('not finite');
    return parsed;
  } catch {
    throw new DomainValidationError(`${field} must be a finite decimal value`);
  }
}

function money(value: Decimal): string {
  return value.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2);
}

export function sumDecimals(values: readonly string[]): string {
  return values.reduce((total, value) => total.plus(decimal(value, 'Amount')), new Decimal(0)).toString();
}

export function sumMoney(values: readonly string[]): string {
  return money(values.reduce((total, value) => total.plus(decimal(value, 'Amount')), new Decimal(0)));
}

export interface CollectionReportRecord {
  collectionDate: string;
  customerCode: string;
  customerName: string;
  shift: string;
  milkType: string;
  quantityLiters: string;
  grossAmount: string;
  loanRecovery: string;
  netAmount: string;
}

export type CollectionReportGrouping = 'date' | 'customer' | 'shift' | 'milkType';

export interface CollectionReportGroup {
  key: string;
  label: string;
  collectionCount: number;
  quantityLiters: string;
  grossAmount: string;
  loanRecovery: string;
  netAmount: string;
}

export function aggregateCollectionReport(
  records: readonly CollectionReportRecord[],
  grouping: CollectionReportGrouping,
): CollectionReportGroup[] {
  const buckets = new Map<string, CollectionReportRecord[]>();
  const getKey = (record: CollectionReportRecord): string => {
    if (grouping === 'date') return record.collectionDate;
    if (grouping === 'customer') return `${record.customerCode}\u0000${record.customerName}`;
    if (grouping === 'shift') return record.shift;
    return record.milkType;
  };
  for (const record of records) {
    const key = getKey(record);
    const bucket = buckets.get(key) ?? [];
    bucket.push(record);
    buckets.set(key, bucket);
  }
  return [...buckets.entries()].map(([key, bucket]) => {
    const sample = bucket[0]!;
    const label = grouping === 'customer' ? `${sample.customerCode} · ${sample.customerName}`
      : grouping === 'date' ? sample.collectionDate.split('-').reverse().join('/')
        : key;
    return {
      key,
      label,
      collectionCount: bucket.length,
      quantityLiters: sumDecimals(bucket.map((record) => record.quantityLiters)),
      grossAmount: sumMoney(bucket.map((record) => record.grossAmount)),
      loanRecovery: sumMoney(bucket.map((record) => record.loanRecovery)),
      netAmount: sumMoney(bucket.map((record) => record.netAmount)),
    };
  }).sort((left, right) => left.label.localeCompare(right.label, 'en-IN', { numeric: true }));
}

export function calculateMilkAmounts(input: CollectionAmountsInput): CollectionAmounts {
  const quantity = decimal(input.quantityLiters, 'Quantity');
  const rate = decimal(input.rate, 'Rate');
  const bonus = decimal(input.bonus, 'Bonus');
  const reduction = decimal(input.reduction, 'Reduction');
  const loanRecovery = decimal(input.loanRecovery, 'Loan recovery');
  const otherAdjustment = decimal(input.otherAdjustment, 'Other adjustment');

  if (quantity.lte(0)) throw new DomainValidationError('Quantity must be greater than zero');
  if ([rate, bonus, reduction, loanRecovery].some((amount) => amount.isNegative())) {
    throw new DomainValidationError('Rate and deductions must not be negative');
  }

  const gross = quantity.mul(rate).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  const net = gross.plus(bonus).plus(otherAdjustment).minus(reduction).minus(loanRecovery);
  return { grossAmount: money(gross), netAmount: money(net) };
}

export function calculateRate(
  chart: Pick<RateChartVersion, 'basis' | 'entries'>,
  fatValue: string,
  snfValue: string | null,
): string {
  const fat = decimal(fatValue, 'FAT');
  const snf = snfValue === null ? null : decimal(snfValue, 'SNF');

  const entry = chart.entries.find((candidate) => {
    if (chart.basis === 'FAT') return candidate.fat !== null && new Decimal(candidate.fat).eq(fat);
    if (chart.basis === 'SNF') return snf !== null && candidate.snf !== null && new Decimal(candidate.snf).eq(snf);
    return (
      snf !== null &&
      candidate.fat !== null &&
      candidate.snf !== null &&
      new Decimal(candidate.fat).eq(fat) &&
      new Decimal(candidate.snf).eq(snf)
    );
  });

  if (!entry) throw new DomainValidationError('No rate is configured for this FAT/SNF value');
  const rate = decimal(entry.rate, 'Rate');
  if (rate.isNegative()) throw new DomainValidationError('Configured rate must not be negative');
  return rate.toFixed(4);
}

export interface LoanRecoveryInput {
  outstanding: string;
  configuredPerCollection: string;
  override?: string;
}

export function calculateLoanRecovery(input: LoanRecoveryInput): {
  recovered: string;
  remaining: string;
} {
  const outstanding = decimal(input.outstanding, 'Outstanding balance');
  const configured = decimal(input.configuredPerCollection, 'Configured recovery');
  const proposed = input.override === undefined ? configured : decimal(input.override, 'Recovery override');

  if (outstanding.isNegative() || configured.isNegative() || proposed.isNegative()) {
    throw new DomainValidationError('Loan balances and recovery amounts must not be negative');
  }

  const recovered = Decimal.min(outstanding, proposed);
  return {
    recovered: money(recovered),
    remaining: money(outstanding.minus(recovered)),
  };
}
