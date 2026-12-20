import { z } from 'zod';
import type { RateBasis, RateChartEntry } from '@dairyflow/types';

const decimalText = z
  .string()
  .trim()
  .regex(/^-?\d+(\.\d{1,6})?$/, 'Enter a valid decimal number');
const nonNegativeDecimal = z
  .string()
  .trim()
  .regex(/^\d+(\.\d{1,6})?$/, 'Enter a non-negative number');
const positiveDecimal = nonNegativeDecimal.refine(
  (value) => Number(value) > 0,
  'Must be greater than zero',
);

export const collectionDraftSchema = z.object({
  customerId: z.uuid(),
  collectionDate: z.iso.date(),
  collectionTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/),
  shift: z.enum(['MORNING', 'EVENING']),
  milkType: z.string().trim().min(1).max(32),
  rateBasis: z.enum(['FAT', 'SNF', 'FAT_SNF']),
  quantityLiters: positiveDecimal,
  fat: nonNegativeDecimal,
  snf: nonNegativeDecimal.nullable(),
  clr: nonNegativeDecimal.nullable(),
  bonus: nonNegativeDecimal,
  reduction: nonNegativeDecimal,
  loanRecovery: nonNegativeDecimal,
  otherAdjustment: decimalText,
});

export type CollectionDraft = z.infer<typeof collectionDraftSchema>;

export const collectionDraftStorageSchema = z
  .object({
    customerId: z.uuid().nullable(),
    customerSearch: z.string().max(128),
    collectionDate: z.string().max(16),
    collectionTime: z.string().max(12),
    shift: z.enum(['MORNING', 'EVENING']),
    milkType: z.string().max(32),
    // Existing locally saved drafts predate selectable rate bases.
    rateBasis: z.enum(['FAT', 'SNF', 'FAT_SNF']).default('FAT'),
    quantityLiters: z.string().max(24),
    fat: z.string().max(24),
    snf: z.string().max(24),
    clr: z.string().max(24),
    bonus: z.string().max(24),
    reduction: z.string().max(24),
    loanRecoveryOverride: z.string().max(24),
    otherAdjustment: z.string().max(24),
  })
  .strict();

export const localCollectionInputSchema = collectionDraftSchema
  .extend({
    draftId: z.uuid(),
    dairyId: z.uuid(),
    deviceId: z.uuid(),
    userId: z.uuid(),
    role: z.enum(['OWNER', 'MANAGER', 'OPERATOR']),
    loanRecoveryOverride: nonNegativeDecimal.optional(),
  })
  .strict();

export type LocalCollectionInput = z.infer<typeof localCollectionInputSchema>;

export type CustomerMilkType = 'COW' | 'BUFFALO';

export function customerNumberRange(milkType: CustomerMilkType): { start: number; end: number } {
  return milkType === 'COW' ? { start: 1, end: 500 } : { start: 500, end: 1000 };
}

export function nextCustomerCode(codes: readonly string[], milkType: CustomerMilkType): string | null {
  const { start, end } = customerNumberRange(milkType);
  const used = new Set(codes.filter((code) => /^\d+$/.test(code)).map(Number));
  const highest = Math.max(start - 1, ...[...used].filter((number) => number >= start && number <= end));
  if (highest < end) return String(highest + 1);
  for (let number = start; number <= end; number += 1) if (!used.has(number)) return String(number);
  return null;
}

export const customerCreateSchema = z
  .object({
    customerCode: z
      .string()
      .trim()
      .regex(/^\d{1,4}$/, 'Enter a numeric customer number'),
    name: z.string().trim().min(1).max(120),
    mobile: z.string().trim().max(32).nullable(),
    address: z.string().trim().max(500).nullable(),
    milkType: z.enum(['COW', 'BUFFALO']),
    milkTypes: z.array(z.enum(['COW', 'BUFFALO'])).length(1).optional(),
    joiningDate: z.iso.date(),
  })
  .strict()
  .superRefine((customer, context) => {
    const number = Number(customer.customerCode);
    const range = customerNumberRange(customer.milkType);
    if (number < range.start || number > range.end) {
      context.addIssue({ code: 'custom', path: ['customerCode'], message: `${customer.milkType === 'COW' ? 'Cow' : 'Buffalo'} customer number must be ${range.start}–${range.end}.` });
    }
    if (customer.milkTypes && customer.milkTypes[0] !== customer.milkType) {
      context.addIssue({ code: 'custom', path: ['milkTypes'], message: 'Choose one milk type per customer.' });
    }
  })
  .transform((customer) => ({ ...customer, customerCode: String(Number(customer.customerCode)) }));

export const settlementPaymentSchema = z
  .object({
    amount: positiveDecimal,
    mode: z.enum(['CASH', 'UPI', 'BANK_TRANSFER', 'CHEQUE', 'OTHER']),
    reference: z.string().trim().max(120),
  })
  .strict();

export const customerLoanCreateSchema = z
  .object({
    customerId: z.uuid(),
    loanCode: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z0-9-]{1,32}$/),
    principalAmount: z
      .string()
      .trim()
      .regex(/^\d{1,12}(?:\.\d{1,2})?$/, 'Enter an amount with up to two decimal places')
      .refine((value) => Number(value) > 0, 'Loan amount must be greater than zero'),
    reductionPerCollection: z
      .string()
      .trim()
      .regex(/^\d{1,12}(?:\.\d{1,2})?$/, 'Enter an amount with up to two decimal places'),
    startedOn: z.iso.date(),
    dueOn: z.iso.date().nullable(),
    notes: z.string().trim().max(500),
  })
  .strict()
  .refine((value) => value.dueOn === null || value.dueOn >= value.startedOn, {
    message: 'Due date must be on or after the loan start date',
    path: ['dueOn'],
  });

export const customerLoanPaymentSchema = z
  .object({
    amount: z
      .string()
      .trim()
      .regex(/^\d{1,12}(?:\.\d{1,2})?$/, 'Enter an amount with up to two decimal places')
      .refine((value) => Number(value) > 0, 'Payment must be greater than zero'),
    note: z.string().trim().max(500),
  })
  .strict();

const validTimezone = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .refine((value) => {
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: value });
      return true;
    } catch {
      return false;
    }
  }, 'Choose a valid IANA timezone');

export const dairySettingsSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    ownerName: z.string().trim().max(120),
    mobile: z.string().trim().max(32),
    address: z.string().trim().max(500),
    timezone: validTimezone,
    footerMessage: z.string().trim().max(120),
    billingMode: z.enum(['TEN_DAY', 'CUSTOM']),
  })
  .strict();
export type DairySettings = z.infer<typeof dairySettingsSchema>;

export const dairyUserGrantSchema = z
  .object({
    phone: z
      .string()
      .trim()
      .regex(/^\+[1-9]\d{7,14}$/, 'Enter the user’s verified phone in international format'),
    displayName: z.string().trim().min(1).max(120),
    role: z.enum(['OWNER', 'MANAGER', 'OPERATOR']),
  })
  .strict();
export type DairyUserGrant = z.infer<typeof dairyUserGrantSchema>;

export const dairyProfileSchema = z
  .object({
    displayName: z.string().trim().min(1).max(120),
  })
  .strict();

export function parseRateChartEntriesCsv(basis: RateBasis, value: string): RateChartEntry[] {
  const lines = value
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length === 0) throw new Error('Add at least one rate row.');
  const expectedColumns = basis === 'FAT_SNF' ? 3 : 2;
  const first = lines[0]?.split(',').map((cell) => cell.trim().toUpperCase()) ?? [];
  const hasHeader =
    first.join(',') ===
    (basis === 'FAT' ? 'FAT,RATE' : basis === 'SNF' ? 'SNF,RATE' : 'FAT,SNF,RATE');
  const dataLines = hasHeader ? lines.slice(1) : lines;
  if (dataLines.length === 0) throw new Error('Add rate rows below the CSV header.');
  const seen = new Set<string>();
  return dataLines.map((line, index) => {
    const columns = line.split(',').map((cell) => cell.trim());
    if (columns.length !== expectedColumns) {
      throw new Error(
        `Row ${index + (hasHeader ? 2 : 1)} must have ${expectedColumns} comma-separated values.`,
      );
    }
    const fatValue = basis === 'SNF' ? null : columns[0];
    const snfValue = basis === 'FAT' ? null : basis === 'SNF' ? columns[0] : columns[1];
    const rateValue = columns[expectedColumns - 1];
    const measurement = /^\d{1,3}(?:\.\d{1,3})?$/;
    const rate = /^\d{1,6}(?:\.\d{1,4})?$/;
    if (
      (fatValue !== null && !measurement.test(fatValue ?? '')) ||
      (snfValue !== null && !measurement.test(snfValue ?? ''))
    ) {
      throw new Error(`Row ${index + (hasHeader ? 2 : 1)} has an invalid FAT or SNF value.`);
    }
    if (!rate.test(rateValue ?? ''))
      throw new Error(`Row ${index + (hasHeader ? 2 : 1)} has an invalid rate.`);
    const key = `${fatValue === null ? '' : Number(fatValue)}|${snfValue === null ? '' : Number(snfValue)}`;
    if (seen.has(key))
      throw new Error(`Row ${index + (hasHeader ? 2 : 1)} repeats a FAT/SNF combination.`);
    seen.add(key);
    return { fat: fatValue ?? null, snf: snfValue ?? null, rate: rateValue ?? '' };
  });
}

export const collectionSaveCommandSchema = z.object({
  id: z.uuid(),
  idempotencyKey: z.uuid(),
  dairyId: z.uuid(),
  customerId: z.uuid(),
  deviceId: z.uuid(),
  rateChartId: z.uuid(),
  rateChartVersionId: z.uuid(),
  rateChartVersion: z.number().int().positive(),
  collectionDate: z.iso.date(),
  collectionTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/),
  shift: z.enum(['MORNING', 'EVENING']),
  milkType: z.string().trim().min(1).max(32),
  quantityLiters: positiveDecimal,
  fat: nonNegativeDecimal,
  snf: nonNegativeDecimal.nullable(),
  clr: nonNegativeDecimal.nullable(),
  rate: nonNegativeDecimal,
  grossAmount: nonNegativeDecimal,
  bonus: nonNegativeDecimal,
  reduction: nonNegativeDecimal,
  loanRecovery: nonNegativeDecimal,
  otherAdjustment: decimalText,
  netAmount: decimalText,
  receiptNumber: z.string().min(8).max(128),
});

export const ipcCollectionCreateSchema = z
  .object({
    draftId: z.uuid(),
    dairyId: z.uuid(),
    customerId: z.uuid(),
    deviceId: z.uuid(),
    collectionDate: z.iso.date(),
    collectionTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/),
    shift: z.enum(['MORNING', 'EVENING']),
    milkType: z.string().trim().min(1).max(32),
    quantityLiters: nonNegativeDecimal,
    fat: nonNegativeDecimal,
    snf: nonNegativeDecimal.nullable(),
    clr: nonNegativeDecimal.nullable(),
  })
  .strict();
