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

export function calculateSettlementPayments(
  payments: readonly { amount: string; reversal: boolean }[],
): string {
  return sumMoney(payments.map((payment) => payment.reversal ? `-${payment.amount}` : payment.amount));
}

export function calculateSettlementBalance(input: {
  netPayable: string;
  previousBalance: string;
  paymentsReceived: string;
}): string {
  return sumMoney([input.netPayable, input.previousBalance, `-${input.paymentsReceived}`]);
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

export interface PaymentReconciliationRecord {
  paidOn: string;
  customerCode: string;
  customerName: string;
  mode: string;
  amount: string;
  reversal: boolean;
}

export interface PaymentReconciliationGroup {
  key: string;
  label: string;
  entries: number;
  received: string;
  reversed: string;
  netReceived: string;
  modeBreakdown: readonly { mode: string; entries: number; netReceived: string }[];
}

export function aggregatePaymentReconciliation(
  records: readonly PaymentReconciliationRecord[],
): PaymentReconciliationGroup[] {
  const buckets = new Map<string, PaymentReconciliationRecord[]>();
  for (const record of records) {
    const key = `${record.customerCode}\u0000${record.customerName}`;
    const bucket = buckets.get(key) ?? [];
    bucket.push(record);
    buckets.set(key, bucket);
  }
  return [...buckets.entries()].map(([key, bucket]) => {
    const sample = bucket[0]!;
    const received = sumMoney(bucket.filter((row) => !row.reversal).map((row) => row.amount));
    const reversed = sumMoney(bucket.filter((row) => row.reversal).map((row) => row.amount));
    const modes = new Map<string, PaymentReconciliationRecord[]>();
    for (const row of bucket) {
      const modeRows = modes.get(row.mode) ?? [];
      modeRows.push(row);
      modes.set(row.mode, modeRows);
    }
    return {
      key,
      label: `${sample.customerCode} · ${sample.customerName}`,
      entries: bucket.length,
      received,
      reversed,
      netReceived: sumMoney([received, `-${reversed}`]),
      modeBreakdown: [...modes.entries()].map(([mode, rows]) => {
        const modeReceived = sumMoney(rows.filter((row) => !row.reversal).map((row) => row.amount));
        const modeReversed = sumMoney(rows.filter((row) => row.reversal).map((row) => row.amount));
        return { mode, entries: rows.length, netReceived: sumMoney([modeReceived, `-${modeReversed}`]) };
      }).sort((left, right) => left.mode.localeCompare(right.mode)),
    };
  }).sort((left, right) => left.label.localeCompare(right.label, 'en-IN', { numeric: true }));
}

export interface LoanReconciliationLoan {
  id: string;
  customerCode: string;
  customerName: string;
  principalAmount: string;
  startedOn: string;
}

export interface LoanReconciliationTransaction {
  loanId: string;
  transactionDate: string;
  kind: string;
  amount: string;
}

export interface LoanReconciliationGroup {
  key: string;
  label: string;
  loans: number;
  activityCount: number;
  openingBalance: string;
  issued: string;
  repayments: string;
  adjustments: string;
  closingBalance: string;
}

export function aggregateLoanReconciliation(
  loans: readonly LoanReconciliationLoan[],
  transactions: readonly LoanReconciliationTransaction[],
  fromDate: string,
  toDate: string,
): LoanReconciliationGroup[] {
  if (fromDate > toDate) throw new DomainValidationError('Report start date must not be after its end date');
  const transactionMap = new Map<string, LoanReconciliationTransaction[]>();
  for (const transaction of transactions) {
    const bucket = transactionMap.get(transaction.loanId) ?? [];
    bucket.push(transaction);
    transactionMap.set(transaction.loanId, bucket);
  }
  const customerMap = new Map<string, {
    code: string; name: string; loans: number; activityCount: number;
    opening: string[]; issued: string[]; repayments: string[]; adjustments: string[]; closing: string[];
  }>();

  for (const loan of loans) {
    if (loan.startedOn > toDate) continue;
    const customerKey = `${loan.customerCode}\u0000${loan.customerName}`;
    const aggregate = customerMap.get(customerKey) ?? {
      code: loan.customerCode, name: loan.customerName, loans: 0, activityCount: 0,
      opening: [], issued: [], repayments: [], adjustments: [], closing: [],
    };
    const loanTransactions = transactionMap.get(loan.id) ?? [];
    const openingTransactions = loanTransactions.filter((row) => row.transactionDate < fromDate);
    const periodTransactions = loanTransactions.filter((row) => row.transactionDate >= fromDate && row.transactionDate <= toDate);
    const throughEndTransactions = loanTransactions.filter((row) => row.transactionDate <= toDate);
    const wasOpenAtStart = loan.startedOn < fromDate;
    const issuedInPeriod = loan.startedOn >= fromDate && loan.startedOn <= toDate;
    const opening = sumMoney([...(wasOpenAtStart ? [loan.principalAmount] : []), ...openingTransactions.map((row) => row.amount)]);
    const issued = issuedInPeriod ? loan.principalAmount : '0.00';
    const repaymentRows = periodTransactions.filter((row) => row.kind === 'MANUAL_PAYMENT' || row.kind === 'COLLECTION_RECOVERY');
    const adjustmentRows = periodTransactions.filter((row) => row.kind !== 'MANUAL_PAYMENT' && row.kind !== 'COLLECTION_RECOVERY');
    const repayments = sumMoney(repaymentRows.map((row) => decimal(row.amount, 'Amount').abs().toFixed(2)));
    const adjustments = sumMoney(adjustmentRows.map((row) => row.amount));
    const closing = sumMoney([loan.principalAmount, ...throughEndTransactions.map((row) => row.amount)]);

    aggregate.loans += 1;
    aggregate.activityCount += Number(issuedInPeriod) + periodTransactions.filter((row) => row.kind !== 'CREATED').length;
    aggregate.opening.push(opening);
    aggregate.issued.push(issued);
    aggregate.repayments.push(repayments);
    aggregate.adjustments.push(adjustments);
    aggregate.closing.push(closing);
    customerMap.set(customerKey, aggregate);
  }

  return [...customerMap.entries()].map(([key, group]) => ({
    key,
    label: `${group.code} · ${group.name}`,
    loans: group.loans,
    activityCount: group.activityCount,
    openingBalance: sumMoney(group.opening),
    issued: sumMoney(group.issued),
    repayments: sumMoney(group.repayments),
    adjustments: sumMoney(group.adjustments),
    closingBalance: sumMoney(group.closing),
  })).sort((left, right) => left.label.localeCompare(right.label, 'en-IN', { numeric: true }));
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
  if (chart.basis !== 'FAT' && snf === null) {
    throw new DomainValidationError(`${chart.basis === 'SNF' ? 'SNF' : 'FAT and SNF'} values are required by the selected rate chart`);
  }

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
