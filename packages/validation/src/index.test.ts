import { describe, expect, it } from 'vitest';
import {
  collectionDraftSchema,
  collectionDraftStorageSchema,
  customerCreateSchema,
  customerLoanCreateSchema,
  customerLoanPaymentSchema,
  dairySettingsSchema,
  dairyUserGrantSchema,
  parseRateChartEntriesCsv,
} from './index.js';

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

describe('collectionDraftStorageSchema', () => {
  it('defaults older saved drafts to the FAT rate basis', () => {
    const draft = {
      customerId: null,
      customerSearch: '',
      collectionDate: '',
      collectionTime: '',
      shift: 'MORNING',
      milkType: 'COW',
      quantityLiters: '',
      fat: '',
      snf: '',
      clr: '',
      bonus: '0.00',
      reduction: '0.00',
      loanRecoveryOverride: '',
      otherAdjustment: '0.00',
    };
    expect(collectionDraftStorageSchema.parse(draft).rateBasis).toBe('FAT');
  });
});

describe('customer form validation', () => {
  it('normalizes customer codes and accepts optional contact details', () => {
    expect(
      customerCreateSchema.parse({
        customerCode: ' 001 ',
        name: ' Anita Rao ',
        mobile: null,
        address: null,
        milkType: 'COW',
        joiningDate: '2026-09-29',
      }),
    ).toMatchObject({ customerCode: '1', name: 'Anita Rao', mobile: null, address: null });
  });

  it('rejects invalid customer codes, empty names and invalid joining dates', () => {
    const customer = {
      customerCode: '001',
      name: 'Anita Rao',
      mobile: null,
      address: null,
      milkType: 'COW',
      joiningDate: '2026-09-29',
    };
    expect(customerCreateSchema.safeParse({ ...customer, customerCode: '001 A' }).success).toBe(
      false,
    );
    expect(customerCreateSchema.safeParse({ ...customer, name: ' ' }).success).toBe(false);
    expect(customerCreateSchema.safeParse({ ...customer, joiningDate: '29/09/2026' }).success).toBe(
      false,
    );
  });

  it('accepts the shared 500 boundary for either animal type', () => {
    const customer = {
      customerCode: '500',
      name: 'Vinay Dairy Customer',
      mobile: null,
      address: null,
      joiningDate: '2026-10-20',
    };
    expect(customerCreateSchema.safeParse({ ...customer, milkType: 'COW' }).success).toBe(true);
    expect(customerCreateSchema.safeParse({ ...customer, milkType: 'BUFFALO' }).success).toBe(true);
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

  it('accepts more than the former 10,000 row ceiling', () => {
    const rows = Array.from(
      { length: 10_001 },
      (_, index) => `${(index / 1000).toFixed(3)},25`,
    ).join('\n');
    expect(parseRateChartEntriesCsv('FAT', rows)).toHaveLength(10_001);
  });
});

describe('loan form validation', () => {
  it('normalizes loan codes and permits a nullable due date', () => {
    expect(
      customerLoanCreateSchema.parse({
        customerId: '00000000-0000-4000-8000-000000000001',
        loanCode: ' loan-4 ',
        principalAmount: '5000.00',
        reductionPerCollection: '100',
        startedOn: '2026-09-01',
        dueOn: null,
        notes: '',
      }),
    ).toMatchObject({ loanCode: 'LOAN-4', dueOn: null });
  });

  it('rejects invalid date order, non-positive amounts and excess decimal precision', () => {
    const base = {
      customerId: '00000000-0000-4000-8000-000000000001',
      loanCode: 'L-1',
      principalAmount: '5000.00',
      reductionPerCollection: '100',
      startedOn: '2026-09-10',
      dueOn: '2026-09-01',
      notes: '',
    };
    expect(customerLoanCreateSchema.safeParse(base).success).toBe(false);
    expect(customerLoanPaymentSchema.safeParse({ amount: '0', note: '' }).success).toBe(false);
    expect(customerLoanPaymentSchema.safeParse({ amount: '10.001', note: '' }).success).toBe(false);
  });
});

describe('dairy administration validation', () => {
  it('accepts valid tenant settings and rejects invalid timezones or billing modes', () => {
    const settings = {
      name: 'Green Valley Dairy',
      ownerName: 'Asha',
      mobile: '+919876543210',
      address: '',
      timezone: 'Asia/Kolkata',
      footerMessage: 'Thank you',
      billingMode: 'CUSTOM',
    };
    expect(dairySettingsSchema.parse(settings).billingMode).toBe('CUSTOM');
    expect(dairySettingsSchema.safeParse({ ...settings, timezone: 'Mars/Olympus' }).success).toBe(
      false,
    );
    expect(dairySettingsSchema.safeParse({ ...settings, billingMode: 'WEEKLY' }).success).toBe(
      false,
    );
  });

  it('requires a verified international phone format and an assigned dairy role', () => {
    const user = { phone: '+919876543210', displayName: 'Collection Operator', role: 'OPERATOR' };
    expect(dairyUserGrantSchema.parse(user)).toEqual(user);
    expect(dairyUserGrantSchema.safeParse({ ...user, phone: '9876543210' }).success).toBe(false);
    expect(dairyUserGrantSchema.safeParse({ ...user, role: 'SUPERADMIN' }).success).toBe(false);
  });
});
