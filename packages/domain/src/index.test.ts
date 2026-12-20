import { describe, expect, it } from 'vitest';
import { aggregateCollectionReport, aggregateLoanReconciliation, aggregatePaymentReconciliation, calculateLoanRecovery, calculateMilkAmounts, calculateRate, calculateSettlementBalance, calculateSettlementPayments, sumMoney } from './index.js';

describe('calculateMilkAmounts', () => {
  it('uses decimal arithmetic and rounds money to paise', () => {
    expect(
      calculateMilkAmounts({
        quantityLiters: '1.25',
        rate: '32.125',
        bonus: '0.10',
        reduction: '1.00',
        loanRecovery: '2.00',
        otherAdjustment: '-0.25',
      }),
    ).toEqual({ grossAmount: '40.16', netAmount: '37.01' });
  });

  it('rejects zero or negative quantity', () => {
    expect(() =>
      calculateMilkAmounts({
        quantityLiters: '0',
        rate: '20',
        bonus: '0',
        reduction: '0',
        loanRecovery: '0',
        otherAdjustment: '0',
      }),
    ).toThrow(/greater than zero/);
  });

  it('calculates net from the rounded gross amount used on the ledger', () => {
    expect(calculateMilkAmounts({
      quantityLiters: '1',
      rate: '1.005',
      bonus: '0',
      reduction: '0.004',
      loanRecovery: '0',
      otherAdjustment: '0',
    })).toEqual({ grossAmount: '1.01', netAmount: '1.01' });
  });
});

describe('calculateRate', () => {
  it('finds exact FAT + SNF matrix values', () => {
    expect(
      calculateRate(
        {
          basis: 'FAT_SNF',
          entries: [
            { fat: '3.50', snf: '8.50', rate: '34.25' },
            { fat: '3.50', snf: '9.00', rate: '35.00' },
          ],
        },
        '3.5',
        '8.500',
      ),
    ).toBe('34.2500');
  });

  it('fails when a configured point is missing', () => {
    expect(() =>
      calculateRate({ basis: 'FAT', entries: [] }, '4', null),
    ).toThrow(/No rate is configured/);
  });

  it('explains when a selected SNF-based chart has no SNF measurement', () => {
    expect(() => calculateRate({ basis: 'SNF', entries: [] }, '4', null)).toThrow(/SNF values are required/);
    expect(() => calculateRate({ basis: 'FAT_SNF', entries: [] }, '4', null)).toThrow(/FAT and SNF values are required/);
  });
});

describe('calculateLoanRecovery', () => {
  it('caps recovery at the remaining loan balance', () => {
    expect(calculateLoanRecovery({ outstanding: '60', configuredPerCollection: '100' })).toEqual({
      recovered: '60.00',
      remaining: '0.00',
    });
  });

  it('uses an authorized override amount as the proposed deduction', () => {
    expect(
      calculateLoanRecovery({ outstanding: '5000', configuredPerCollection: '100', override: '75' }),
    ).toEqual({ recovered: '75.00', remaining: '4925.00' });
  });
});

describe('sumMoney', () => {
  it('totals large financial values without binary floating point drift', () => {
    expect(sumMoney(['999999999999.99', '0.01', '0.02'])).toBe('1000000000000.02');
  });
});

describe('settlement payment totals', () => {
  it('subtracts reversed payments and calculates the remaining payable with decimals', () => {
    const paymentsReceived = calculateSettlementPayments([
      { amount: '50.10', reversal: false },
      { amount: '25.05', reversal: false },
      { amount: '5.05', reversal: true },
    ]);
    expect(paymentsReceived).toBe('70.10');
    expect(calculateSettlementBalance({ netPayable: '101.25', previousBalance: '10.00', paymentsReceived })).toBe('41.15');
  });
});

describe('aggregateCollectionReport', () => {
  it('groups customer collections with decimal-safe litres and financial totals', () => {
    expect(aggregateCollectionReport([
      { collectionDate: '2026-09-29', customerCode: '002', customerName: 'Meera', shift: 'EVENING', milkType: 'BUFFALO', quantityLiters: '1.10', grossAmount: '40.01', loanRecovery: '5.00', netAmount: '35.01' },
      { collectionDate: '2026-09-29', customerCode: '001', customerName: 'Anita', shift: 'MORNING', milkType: 'COW', quantityLiters: '0.20', grossAmount: '6.01', loanRecovery: '0.00', netAmount: '6.01' },
      { collectionDate: '2026-09-30', customerCode: '002', customerName: 'Meera', shift: 'MORNING', milkType: 'BUFFALO', quantityLiters: '0.30', grossAmount: '10.00', loanRecovery: '2.00', netAmount: '8.00' },
    ], 'customer')).toEqual([
      { key: '001\u0000Anita', label: '001 · Anita', collectionCount: 1, quantityLiters: '0.2', grossAmount: '6.01', loanRecovery: '0.00', netAmount: '6.01' },
      { key: '002\u0000Meera', label: '002 · Meera', collectionCount: 2, quantityLiters: '1.4', grossAmount: '50.01', loanRecovery: '7.00', netAmount: '43.01' },
    ]);
  });
});

describe('financial reconciliation reports', () => {
  it('shows payment reversals separately and subtracts them from net receipts', () => {
    expect(aggregatePaymentReconciliation([
      { paidOn: '2026-09-21', customerCode: '001', customerName: 'Anita', mode: 'CASH', amount: '1250.10', reversal: false },
      { paidOn: '2026-09-22', customerCode: '001', customerName: 'Anita', mode: 'UPI', amount: '250.05', reversal: false },
      { paidOn: '2026-09-23', customerCode: '001', customerName: 'Anita', mode: 'UPI', amount: '25.05', reversal: true },
    ])).toEqual([
      { key: '001\u0000Anita', label: '001 · Anita', entries: 3, received: '1500.15', reversed: '25.05', netReceived: '1475.10', modeBreakdown: [
        { mode: 'CASH', entries: 1, netReceived: '1250.10' },
        { mode: 'UPI', entries: 2, netReceived: '225.00' },
      ] },
    ]);
  });

  it('reconciles loan opening, disbursement, recoveries, adjustments, and closing balance', () => {
    expect(aggregateLoanReconciliation([
      { id: 'loan-1', customerCode: '001', customerName: 'Anita', principalAmount: '1000.00', startedOn: '2026-09-01' },
      { id: 'loan-2', customerCode: '001', customerName: 'Anita', principalAmount: '500.00', startedOn: '2026-09-21' },
    ], [
      { loanId: 'loan-1', transactionDate: '2026-09-10', kind: 'MANUAL_PAYMENT', amount: '-125.10' },
      { loanId: 'loan-1', transactionDate: '2026-09-22', kind: 'COLLECTION_RECOVERY', amount: '-25.05' },
      { loanId: 'loan-1', transactionDate: '2026-09-23', kind: 'ADJUSTMENT', amount: '10.00' },
      { loanId: 'loan-2', transactionDate: '2026-09-21', kind: 'CREATED', amount: '0.00' },
    ], '2026-09-20', '2026-09-30')).toEqual([
      { key: '001\u0000Anita', label: '001 · Anita', loans: 2, activityCount: 3, openingBalance: '874.90', issued: '500.00', repayments: '25.05', adjustments: '10.00', closingBalance: '1359.85' },
    ]);
  });
});
