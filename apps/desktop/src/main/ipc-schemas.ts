import { z } from 'zod';
import { localCollectionInputSchema } from '@dairyflow/validation';

const supabaseAuthStorageKeyPattern =
  /^sb-[A-Za-z0-9-]+-auth-token(?:-flows-code-verifier|-code-verifier|-flow-[A-Za-z0-9_-]{8,64}-code-verifier)?$/;
const isoTimestampSchema = z.iso.datetime({ offset: true });

export const secureStorageKeySchema = z.string().max(160).regex(supabaseAuthStorageKeyPattern);

export const secureStorageReadSchema = z.object({ key: secureStorageKeySchema }).strict();
export const secureStorageWriteSchema = z
  .object({
    key: secureStorageKeySchema,
    value: z.string().max(12_000),
  })
  .strict();
export const dairyLookupIpcSchema = z
  .object({
    dairyCode: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z0-9-]{3,24}$/),
  })
  .strict();

export const dairyContextSchema = z
  .object({
    dairyId: z.uuid(),
    dairyName: z.string().trim().min(1).max(120),
    dairyCode: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z0-9-]{3,24}$/),
    userId: z.uuid(),
    role: z.enum(['OWNER', 'MANAGER', 'OPERATOR']),
    userName: z.string().trim().min(1).max(120).optional(),
    dairyFooterMessage: z.string().max(120).optional(),
    dairyTimezone: z.string().min(1).max(64).optional(),
    billingMode: z.enum(['TEN_DAY', 'CUSTOM']).optional(),
    lastVerifiedAt: isoTimestampSchema.optional(),
  })
  .strict();

export const printerSettingsIpcSchema = z
  .object({
    dailyReceiptPrinter: z.string().trim().max(256).nullable(),
    settlementPrinter: z.string().trim().max(256).nullable(),
    silentPrintEnabled: z.boolean(),
  })
  .strict();

export const printerTestIpcSchema = z.object({ document: z.enum(['RECEIPT', 'A5']) }).strict();

export const customerSnapshotsSchema = z
  .array(
    z
      .object({
        id: z.uuid(),
        dairyId: z.uuid(),
        customerCode: z.string().trim().min(1).max(32),
        name: z.string().trim().min(1).max(120),
        mobile: z.string().max(32).nullable(),
        address: z.string().max(500).nullable(),
        milkType: z.string().trim().min(1).max(32),
        milkTypes: z.array(z.enum(['COW', 'BUFFALO'])).min(1).max(2).optional(),
        joiningDate: z.iso.date(),
        active: z.boolean(),
        version: z.number().int().positive(),
        updatedAt: isoTimestampSchema,
      })
      .strict(),
  )
  .max(5000);

export const rateChartSnapshotsSchema = z
  .array(
    z
      .object({
        id: z.uuid(),
        dairyId: z.uuid(),
        chartId: z.uuid(),
        chartName: z.string().trim().min(1).max(120),
        version: z.number().int().positive(),
        basis: z.enum(['FAT', 'SNF', 'FAT_SNF']),
        milkType: z.string().trim().min(1).max(32),
        effectiveFrom: isoTimestampSchema,
        effectiveUntil: isoTimestampSchema.nullable(),
        active: z.boolean(),
        entries: z.array(
          z
            .object({
              fat: z.string().nullable(),
              snf: z.string().nullable(),
              rate: z.string().regex(/^\d+(\.\d{1,4})?$/),
            })
            .strict(),
        ),
      })
      .strict(),
  )
  .max(1000);

export const loanSnapshotsSchema = z
  .array(
    z
      .object({
        id: z.uuid(),
        dairyId: z.uuid(),
        customerId: z.uuid(),
        loanCode: z.string().trim().min(1).max(64),
        principalAmount: z.string().regex(/^\d+(\.\d{1,2})?$/),
        reductionPerCollection: z.string().regex(/^\d+(\.\d{1,2})?$/),
        startedOn: z.iso.date(),
        dueOn: z.iso.date().nullable(),
        status: z.enum(['ACTIVE', 'COMPLETED', 'PAUSED', 'CANCELLED']),
        createdAt: isoTimestampSchema,
        version: z.number().int().positive(),
      })
      .strict(),
  )
  .max(2000);

export const loanTransactionSnapshotsSchema = z
  .array(
    z
      .object({
        id: z.uuid(),
        dairyId: z.uuid(),
        loanId: z.uuid(),
        collectionId: z.uuid().nullable(),
        idempotencyKey: z.uuid(),
        kind: z.string().min(1).max(48),
        amount: z.string().regex(/^-?\d+(\.\d{1,2})?$/),
        note: z.string().max(500).nullable(),
        createdBy: z.uuid(),
        createdAt: isoTimestampSchema,
      })
      .strict(),
  )
  .max(20_000);

export const serverCollectionSnapshotsSchema = z.array(z.object({
  id: z.uuid(), dairyId: z.uuid(), customerId: z.uuid(), deviceId: z.uuid(), createdBy: z.uuid(),
  idempotencyKey: z.uuid(), receiptNumber: z.string().min(1).max(80), collectionDate: z.iso.date(),
  collectionTime: z.string().min(1).max(16), shift: z.enum(['MORNING', 'EVENING']),
  milkType: z.string().min(1).max(32), quantityLiters: z.string().min(1).max(32), fat: z.string().min(1).max(32),
  snf: z.string().max(32).nullable(), clr: z.string().max(32).nullable(), rateChartId: z.uuid(),
  rateChartVersionId: z.uuid(), rateChartVersion: z.number().int().positive(), rate: z.string().min(1).max(32),
  grossAmount: z.string().min(1).max(32), bonus: z.string().min(1).max(32), reduction: z.string().min(1).max(32),
  loanRecovery: z.string().min(1).max(32), otherAdjustment: z.string().min(1).max(32), netAmount: z.string().min(1).max(32),
  createdAt: isoTimestampSchema, updatedAt: isoTimestampSchema, voidedAt: isoTimestampSchema.nullable(),
}).strict()).max(20_000);

export const serverMilkSaleSnapshotsSchema = z.array(z.object({
  id: z.uuid(), dairyId: z.uuid(), deviceId: z.uuid(), receiptNumber: z.string().min(1).max(80),
  soldAt: isoTimestampSchema, saleDate: z.iso.date(), milkType: z.enum(['COW', 'BUFFALO']),
  quantityLiters: z.string().min(1).max(32), rate: z.string().min(1).max(32), totalAmount: z.string().min(1).max(32),
  note: z.string().max(120).nullable(), createdBy: z.uuid(), createdAt: isoTimestampSchema,
  voidedAt: isoTimestampSchema.nullable(),
}).strict()).max(20_000);

export const collectionVoidLocalIpcSchema = z
  .object({
    collectionId: z.uuid(),
    voidedAt: isoTimestampSchema,
    reason: z.string().trim().min(3).max(500),
    loanReversals: loanTransactionSnapshotsSchema,
    loanStatusUpdates: z
      .array(
        z
          .object({
            id: z.uuid(),
            status: z.enum(['ACTIVE', 'COMPLETED', 'PAUSED', 'CANCELLED']),
            version: z.number().int().positive(),
          })
          .strict(),
      )
      .max(20_000),
  })
  .strict();

export const searchCustomersIpcSchema = z
  .object({
    query: z.string().trim().max(128),
    limit: z.number().int().min(1).max(100).optional(),
  })
  .strict();

export const collectionInputIpcSchema = localCollectionInputSchema.strict();
export const milkSaleInputIpcSchema = z.object({
  milkType: z.enum(['COW', 'BUFFALO']),
  quantityLiters: z.string().trim().max(12),
  rate: z.string().trim().max(12),
  soldAt: isoTimestampSchema,
  note: z.string().trim().max(120).nullable().optional(),
}).strict();
export const listMilkSalesIpcSchema = z.object({
  saleDate: z.iso.date(),
  limit: z.number().int().min(1).max(500).optional(),
}).strict();
export const milkSaleReceiptPrintIpcSchema = z.object({
  dairyName: z.string().trim().min(1).max(120),
  dairyCode: z.string().trim().min(1).max(24),
  receiptNumber: z.string().trim().min(1).max(80),
  date: z.string().trim().min(1).max(20),
  time: z.string().trim().min(1).max(20),
  milkType: z.enum(['COW', 'BUFFALO']),
  quantityLiters: z.string().max(32),
  rate: z.string().max(32),
  totalAmount: z.string().max(32),
  note: z.string().max(120).nullable(),
}).strict();
export const listCollectionsIpcSchema = z
  .object({
    limit: z.number().int().min(1).max(500).optional(),
    offset: z.number().int().min(0).max(1_000_000).optional(),
    customerCode: z.string().trim().max(32).optional(),
    collectionDate: z.iso.date().optional(),
    fromDate: z.iso.date().optional(),
    toDate: z.iso.date().optional(),
  })
  .strict();
export const navigationPageIpcSchema = z
  .object({
    page: z.enum([
      'Dashboard',
      'Daily collection',
      'Collection records',
      'Customers',
      'Rate charts',
      'Payments / 10-Day Bills',
      'Loans',
      'Reports',
      'Sync status',
      'Settings',
      'Users / Profile',
      'Printers',
    ]),
  })
  .strict();
export const listLoansIpcSchema = z
  .object({ limit: z.number().int().min(1).max(2000).optional() })
  .strict();
export const loanLedgerIpcSchema = z
  .object({
    loanId: z.uuid(),
    limit: z.number().int().min(1).max(500).optional(),
  })
  .strict();
export const draftIpcSchema = z
  .object({
    draftId: z.uuid(),
    draft: z.unknown(),
  })
  .strict();
export const draftIdIpcSchema = z.object({ draftId: z.uuid() }).strict();
export const outboxOperationIpcSchema = z.object({ operationId: z.uuid() }).strict();
export const outboxStatusIpcSchema = z
  .object({ limit: z.number().int().min(1).max(200).optional() })
  .strict();
export const outboxConflictIpcSchema = z
  .object({
    operationId: z.uuid(),
    code: z.string().min(1).max(64),
    message: z.string().min(1).max(240),
  })
  .strict();
export const outboxRetryIpcSchema = outboxConflictIpcSchema
  .extend({ retryAt: isoTimestampSchema })
  .strict();

export const receiptPrintIpcSchema = z
  .object({
    dairyName: z.string().min(1).max(120),
    dairyCode: z.string().min(3).max(24),
    date: z.string().max(32),
    time: z.string().max(16),
    receiptNumber: z.string().min(1).max(128),
    customerCode: z.string().max(32),
    customerName: z.string().min(1).max(120),
    shift: z.string().max(24),
    milkType: z.string().max(32),
    quantityLiters: z.string().max(32),
    fat: z.string().max(32),
    snf: z.string().max(32).nullable(),
    clr: z.string().max(32).nullable(),
    rate: z.string().max(32),
    grossAmount: z.string().max(32),
    reduction: z.string().max(32),
    loanRecovery: z.string().max(32),
    bonus: z.string().max(32),
    netAmount: z.string().max(32),
    footerMessage: z.string().max(120),
  })
  .strict();

export const settlementStatementPrintIpcSchema = z
  .object({
    dairyName: z.string().min(1).max(120),
    dairyCode: z.string().min(3).max(24),
    billNumber: z.string().min(1).max(64),
    customerCode: z.string().max(32),
    customerName: z.string().min(1).max(120),
    customerAddress: z.string().max(500).nullable(),
    customerMobile: z.string().max(32).nullable(),
    startsOn: z.string().max(16),
    endsOn: z.string().max(16),
    generatedAt: z.string().min(1).max(64),
    totalLiters: z.string().max(32),
    grossAmount: z.string().max(32),
    bonus: z.string().max(32),
    reductions: z.string().max(32),
    loanRecovery: z.string().max(32),
    otherAdjustment: z.string().max(32),
    netPayable: z.string().max(32),
    previousBalance: z.string().max(32),
    paymentsReceived: z.string().max(32),
    balanceDue: z.string().max(32),
    lines: z
      .array(
        z
          .object({
            date: z.string().max(16),
            shift: z.string().max(24),
            milkType: z.string().max(32),
            quantityLiters: z.string().max(32),
            fat: z.string().max(32),
            snf: z.string().max(32).nullable(),
            clr: z.string().max(32).nullable(),
            rate: z.string().max(32),
            grossAmount: z.string().max(32),
            reduction: z.string().max(32),
            bonus: z.string().max(32),
            note: z.string().max(500).nullable(),
            netAmount: z.string().max(32),
          })
          .strict(),
      )
      .max(1000),
    footerMessage: z.string().max(120),
  })
  .strict();

export const loanStatusPdfIpcSchema = z.object({
  dairyName: z.string().min(1).max(120), dairyCode: z.string().min(3).max(24), loanCode: z.string().min(1).max(64),
  customerCode: z.string().max(32), customerName: z.string().min(1).max(120), mobile: z.string().max(32).nullable(),
  principalAmount: z.string().max(32), outstanding: z.string().max(32), reductionPerCollection: z.string().max(32),
  startedOn: z.string().max(16), estimatedEndOn: z.string().max(16).nullable(), status: z.string().max(24), generatedAt: z.string().max(64),
  entries: z.array(z.object({ kind: z.string().max(48), date: z.string().max(64), amount: z.string().max(32), note: z.string().max(500).nullable() }).strict()).max(2000),
}).strict();

export const collectionReportPrintIpcSchema = z.object({
  dairyName: z.string().min(1).max(120),
  dairyCode: z.string().min(3).max(24),
  periodLabel: z.string().min(1).max(40),
  startsOn: z.string().max(16),
  endsOn: z.string().max(16),
  generatedAt: z.string().min(1).max(64),
  rows: z.array(z.object({
    receiptNumber: z.string().max(128), date: z.string().max(16), time: z.string().max(16),
    customerCode: z.string().max(32), customerName: z.string().max(120), shift: z.string().max(24),
    milkType: z.string().max(32), quantityLiters: z.string().max(32), fat: z.string().max(32),
    snf: z.string().max(32).nullable(), clr: z.string().max(32).nullable(), rate: z.string().max(32),
    grossAmount: z.string().max(32), bonus: z.string().max(32), reduction: z.string().max(32), netAmount: z.string().max(32),
  }).strict()).max(20_000),
  totalLiters: z.string().max(32), grossAmount: z.string().max(32), bonus: z.string().max(32),
  reduction: z.string().max(32), netAmount: z.string().max(32),
}).strict();
