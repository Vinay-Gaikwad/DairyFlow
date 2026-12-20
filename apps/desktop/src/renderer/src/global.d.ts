import type { DairySession } from '@dairyflow/shared';
import type { CollectionReportPdfModel, DailyReceiptModel, LoanStatusPdfModel, MilkSaleReceiptModel, SettlementStatementModel } from '@dairyflow/printing';
import type {
  CustomerSnapshot,
  CollectionSnapshot,
  LoanSnapshot,
  LoanTransactionSnapshot,
  LocalLoanRecord,
  LocalLoanLedgerEntry,
  LocalCollectionQuote,
  LocalCustomerSearchResult,
  LocalDashboardMetrics,
  LocalSyncStatus,
  RateChartVersionSnapshot,
  SavedLocalCollection,
  SavedLocalSale,
  MilkSaleSnapshot,
} from '@dairyflow/database';
import type { LocalCollectionInput } from '@dairyflow/validation';
import type { OutboxStore } from '@dairyflow/sync-engine';

export {};

declare global {
  interface Window {
    dairyFlow: {
      secureStorage: {
        getItem(key: string): Promise<string | null>;
        setItem(key: string, value: string): Promise<void>;
        removeItem(key: string): Promise<void>;
      };
      getRuntimeInfo(): Promise<{
        version: string;
        secureStorageAvailable: boolean;
        localDatabaseReady: boolean;
        localDatabaseError: string | null;
      }>;
      resolveDairyCode(dairyCode: string): Promise<{ dairyId: string; dairyName: string }>;
      activateContext(context: DairySession & { lastVerifiedAt?: string }): Promise<{ deviceId: string }>;
      getActiveContext(): Promise<(DairySession & { lastVerifiedAt?: string }) | null>;
      deactivateContext(): Promise<void>;
      getDeviceId(): Promise<string>;
      printDailyReceipt(model: DailyReceiptModel): Promise<boolean>;
      exportDailyReceiptPdf(model: DailyReceiptModel): Promise<'SAVED' | 'CANCELLED' | 'FAILED'>;
      printMilkSaleReceipt(model: MilkSaleReceiptModel): Promise<boolean>;
      exportMilkSalePdf(model: MilkSaleReceiptModel): Promise<'SAVED' | 'CANCELLED' | 'FAILED'>;
      printSettlement(model: SettlementStatementModel): Promise<boolean>;
      exportSettlementPdf(model: SettlementStatementModel): Promise<'SAVED' | 'CANCELLED' | 'FAILED'>;
      exportLoanPdf(model: LoanStatusPdfModel): Promise<'SAVED' | 'CANCELLED' | 'FAILED'>;
      exportCollectionReportPdf(model: CollectionReportPdfModel): Promise<'SAVED' | 'CANCELLED' | 'FAILED'>;
      printers: {
        list(): Promise<{ name: string; displayName: string }[]>;
        getSettings(): Promise<{ dailyReceiptPrinter: string | null; settlementPrinter: string | null; silentPrintEnabled: boolean }>;
        saveSettings(settings: { dailyReceiptPrinter: string | null; settlementPrinter: string | null; silentPrintEnabled: boolean }): Promise<void>;
        testPrint(document: 'RECEIPT' | 'A5'): Promise<boolean>;
      };
      local: {
        upsertCustomers(rows: readonly CustomerSnapshot[]): Promise<void>;
        upsertRateChartVersions(rows: readonly RateChartVersionSnapshot[]): Promise<void>;
        upsertLoans(rows: readonly LoanSnapshot[]): Promise<void>;
        upsertLoanTransactions(rows: readonly LoanTransactionSnapshot[]): Promise<void>;
        upsertServerCollections(rows: readonly CollectionSnapshot[]): Promise<void>;
        upsertServerMilkSales(rows: readonly MilkSaleSnapshot[]): Promise<void>;
        searchCustomers(query: string, limit?: number): Promise<readonly LocalCustomerSearchResult[]>;
        listCustomers(): Promise<readonly LocalCustomerSearchResult[]>;
        getLoanRecoverySuggestion(customerId: string): Promise<string>;
        listLoans(limit?: number): Promise<readonly LocalLoanRecord[]>;
        listLoanLedger(loanId: string, limit?: number): Promise<readonly LocalLoanLedgerEntry[]>;
        saveCollection(input: LocalCollectionInput): Promise<SavedLocalCollection>;
        quoteCollection(input: LocalCollectionInput): Promise<LocalCollectionQuote>;
        listCollections(limit?: number, offset?: number, filters?: { customerCode?: string; collectionDate?: string; fromDate?: string; toDate?: string }): Promise<readonly SavedLocalCollection[]>;
        saveMilkSale(input: { milkType: 'COW' | 'BUFFALO'; quantityLiters: string; rate: string; soldAt: string; note?: string | null }): Promise<SavedLocalSale>;
        listMilkSales(saleDate: string, limit?: number): Promise<readonly SavedLocalSale[]>;
        applyCollectionVoid(input: {
          collectionId: string;
          voidedAt: string;
          reason: string;
          loanReversals: readonly LoanTransactionSnapshot[];
          loanStatusUpdates: readonly { id: string; status: LoanSnapshot['status']; version: number }[];
        }): Promise<boolean>;
        getDashboardMetrics(date: string): Promise<LocalDashboardMetrics>;
        getSyncStatus(limit?: number): Promise<LocalSyncStatus>;
        saveDraft(draftId: string, draft: unknown): Promise<void>;
        getDraft(draftId: string): Promise<unknown | null>;
        getNavigationPage(): Promise<string | null>;
        saveNavigationPage(page: string): Promise<void>;
      };
      outbox: OutboxStore;
    };
  }
}
