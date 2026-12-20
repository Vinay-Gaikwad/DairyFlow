import { contextBridge, ipcRenderer } from 'electron';
import type {
  CustomerSnapshot,
  CollectionSnapshot,
  LoanSnapshot,
  LoanTransactionSnapshot,
  LocalLoanRecord,
  LocalLoanLedgerEntry,
  LocalCustomerSearchResult,
  RateChartVersionSnapshot,
  LocalDashboardMetrics,
  LocalSyncStatus,
  LocalCollectionQuote,
  SavedLocalCollection,
  SavedLocalSale,
  MilkSaleSnapshot,
} from '@dairyflow/database';
import type { DairySession } from '@dairyflow/shared';
import type { LocalCollectionInput } from '@dairyflow/validation';
import type { OutboxOperation } from '@dairyflow/sync-engine';
import type { CollectionReportPdfModel, DailyReceiptModel, LoanStatusPdfModel, MilkSaleReceiptModel, SettlementStatementModel } from '@dairyflow/printing';

interface PrinterSettings {
  dailyReceiptPrinter: string | null;
  settlementPrinter: string | null;
  silentPrintEnabled: boolean;
}

const secureStorage = {
  getItem: (key: string): Promise<string | null> => ipcRenderer.invoke('dairyflow:secure:get', { key }),
  setItem: (key: string, value: string): Promise<void> => ipcRenderer.invoke('dairyflow:secure:set', { key, value }),
  removeItem: (key: string): Promise<void> => ipcRenderer.invoke('dairyflow:secure:remove', { key }),
};

contextBridge.exposeInMainWorld('dairyFlow', {
  secureStorage,
  getRuntimeInfo: (): Promise<{
    version: string;
    secureStorageAvailable: boolean;
    localDatabaseReady: boolean;
    localDatabaseError: string | null;
  }> =>
    ipcRenderer.invoke('dairyflow:runtime'),
  resolveDairyCode: (dairyCode: string): Promise<{ dairyId: string; dairyName: string }> =>
    ipcRenderer.invoke('dairyflow:dairy:resolve', { dairyCode }),
  activateContext: (context: DairySession & { lastVerifiedAt?: string }): Promise<{ deviceId: string }> =>
    ipcRenderer.invoke('dairyflow:context:activate', context),
  getActiveContext: (): Promise<(DairySession & { lastVerifiedAt?: string }) | null> =>
    ipcRenderer.invoke('dairyflow:context:get'),
  deactivateContext: (): Promise<void> => ipcRenderer.invoke('dairyflow:context:deactivate'),
  getDeviceId: (): Promise<string> => ipcRenderer.invoke('dairyflow:device:id'),
  printDailyReceipt: (model: DailyReceiptModel): Promise<boolean> => ipcRenderer.invoke('dairyflow:print:daily-receipt', model),
  exportDailyReceiptPdf: (model: DailyReceiptModel): Promise<'SAVED' | 'CANCELLED' | 'FAILED'> => ipcRenderer.invoke('dairyflow:export:daily-receipt-pdf', model),
  printMilkSaleReceipt: (model: MilkSaleReceiptModel): Promise<boolean> => ipcRenderer.invoke('dairyflow:print:milk-sale-receipt', model),
  exportMilkSalePdf: (model: MilkSaleReceiptModel): Promise<'SAVED' | 'CANCELLED' | 'FAILED'> => ipcRenderer.invoke('dairyflow:export:milk-sale-pdf', model),
  printSettlement: (model: SettlementStatementModel): Promise<boolean> => ipcRenderer.invoke('dairyflow:print:settlement', model),
  exportSettlementPdf: (model: SettlementStatementModel): Promise<'SAVED' | 'CANCELLED' | 'FAILED'> => ipcRenderer.invoke('dairyflow:export:settlement-pdf', model),
  exportLoanPdf: (model: LoanStatusPdfModel): Promise<'SAVED' | 'CANCELLED' | 'FAILED'> => ipcRenderer.invoke('dairyflow:export:loan-pdf', model),
  exportCollectionReportPdf: (model: CollectionReportPdfModel): Promise<'SAVED' | 'CANCELLED' | 'FAILED'> => ipcRenderer.invoke('dairyflow:export:collection-report-pdf', model),
  printers: {
    list: (): Promise<{ name: string; displayName: string }[]> => ipcRenderer.invoke('dairyflow:printers:list'),
    getSettings: (): Promise<PrinterSettings> => ipcRenderer.invoke('dairyflow:printers:get-settings'),
    saveSettings: (settings: PrinterSettings): Promise<void> => ipcRenderer.invoke('dairyflow:printers:save-settings', settings),
    testPrint: (document: 'RECEIPT' | 'A5'): Promise<boolean> => ipcRenderer.invoke('dairyflow:printers:test-print', { document }),
  },
  local: {
    upsertCustomers: (rows: readonly CustomerSnapshot[]): Promise<void> => ipcRenderer.invoke('dairyflow:local:customers:upsert', rows),
    upsertRateChartVersions: (rows: readonly RateChartVersionSnapshot[]): Promise<void> => ipcRenderer.invoke('dairyflow:local:charts:upsert', rows),
    upsertLoans: (rows: readonly LoanSnapshot[]): Promise<void> => ipcRenderer.invoke('dairyflow:local:loans:upsert', rows),
    upsertLoanTransactions: (rows: readonly LoanTransactionSnapshot[]): Promise<void> => ipcRenderer.invoke('dairyflow:local:loan-transactions:upsert', rows),
    upsertServerCollections: (rows: readonly CollectionSnapshot[]): Promise<void> => ipcRenderer.invoke('dairyflow:local:server-collections:upsert', rows),
    upsertServerMilkSales: (rows: readonly MilkSaleSnapshot[]): Promise<void> => ipcRenderer.invoke('dairyflow:local:server-sales:upsert', rows),
    searchCustomers: (query: string, limit = 50): Promise<readonly LocalCustomerSearchResult[]> => ipcRenderer.invoke('dairyflow:local:customers:search', { query, limit }),
    listCustomers: (): Promise<readonly LocalCustomerSearchResult[]> => ipcRenderer.invoke('dairyflow:local:customers:list'),
    getLoanRecoverySuggestion: (customerId: string): Promise<string> => ipcRenderer.invoke('dairyflow:local:loans:suggestion', { customerId }),
    listLoans: (limit = 500): Promise<readonly LocalLoanRecord[]> => ipcRenderer.invoke('dairyflow:local:loans:list', { limit }),
    listLoanLedger: (loanId: string, limit = 100): Promise<readonly LocalLoanLedgerEntry[]> => ipcRenderer.invoke('dairyflow:local:loans:ledger', { loanId, limit }),
    saveCollection: (input: LocalCollectionInput): Promise<SavedLocalCollection> => ipcRenderer.invoke('dairyflow:local:collections:save', input),
    quoteCollection: (input: LocalCollectionInput): Promise<LocalCollectionQuote> => ipcRenderer.invoke('dairyflow:local:collections:quote', input),
    listCollections: (limit = 100, offset = 0, filters: { customerCode?: string; collectionDate?: string; fromDate?: string; toDate?: string } = {}): Promise<readonly SavedLocalCollection[]> => ipcRenderer.invoke('dairyflow:local:collections:list', { limit, offset, ...filters }),
    saveMilkSale: (input: { milkType: 'COW' | 'BUFFALO'; quantityLiters: string; rate: string; soldAt: string; note?: string | null }): Promise<SavedLocalSale> => ipcRenderer.invoke('dairyflow:local:sales:save', input),
    listMilkSales: (saleDate: string, limit = 500): Promise<readonly SavedLocalSale[]> => ipcRenderer.invoke('dairyflow:local:sales:list', { saleDate, limit }),
    applyCollectionVoid: (input: {
      collectionId: string;
      voidedAt: string;
      reason: string;
      loanReversals: readonly LoanTransactionSnapshot[];
      loanStatusUpdates: readonly { id: string; status: LoanSnapshot['status']; version: number }[];
    }): Promise<boolean> => ipcRenderer.invoke('dairyflow:local:collections:voided', input),
    getDashboardMetrics: (date: string): Promise<LocalDashboardMetrics> => ipcRenderer.invoke('dairyflow:local:dashboard:metrics', { date }),
    saveDraft: (draftId: string, draft: unknown): Promise<void> => ipcRenderer.invoke('dairyflow:local:draft:save', { draftId, draft }),
    getDraft: (draftId: string): Promise<unknown | null> => ipcRenderer.invoke('dairyflow:local:draft:get', { draftId }),
    getNavigationPage: (): Promise<string | null> => ipcRenderer.invoke('dairyflow:local:navigation:get'),
    saveNavigationPage: (page: string): Promise<void> => ipcRenderer.invoke('dairyflow:local:navigation:set', { page }),
    getSyncStatus: (limit = 100): Promise<LocalSyncStatus> => ipcRenderer.invoke('dairyflow:local:outbox:status', { limit }),
  },
  outbox: {
    claimBatch: (limit: number): Promise<readonly OutboxOperation[]> => ipcRenderer.invoke('dairyflow:local:outbox:claim', { limit }),
    markSynced: (operationId: string, serverId: string): Promise<void> => ipcRenderer.invoke('dairyflow:local:outbox:synced', { operationId, serverId }),
    markConflict: (operationId: string, code: string, message: string): Promise<void> => ipcRenderer.invoke('dairyflow:local:outbox:conflict', { operationId, code, message }),
    scheduleRetry: (operationId: string, code: string, message: string, retryAt: string): Promise<void> => ipcRenderer.invoke('dairyflow:local:outbox:retry', { operationId, code, message, retryAt }),
  },
});
