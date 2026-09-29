import type { DairySession } from '@dairyflow/shared';
import type { DailyReceiptModel, SettlementStatementModel } from '@dairyflow/printing';
import type {
  CustomerSnapshot,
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
      printSettlement(model: SettlementStatementModel): Promise<boolean>;
      exportSettlementPdf(model: SettlementStatementModel): Promise<'SAVED' | 'CANCELLED' | 'FAILED'>;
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
        searchCustomers(query: string, limit?: number): Promise<readonly LocalCustomerSearchResult[]>;
        listCustomers(): Promise<readonly LocalCustomerSearchResult[]>;
        getLoanRecoverySuggestion(customerId: string): Promise<string>;
        listLoans(limit?: number): Promise<readonly LocalLoanRecord[]>;
        listLoanLedger(loanId: string, limit?: number): Promise<readonly LocalLoanLedgerEntry[]>;
        saveCollection(input: LocalCollectionInput): Promise<SavedLocalCollection>;
        quoteCollection(input: LocalCollectionInput): Promise<LocalCollectionQuote>;
        listCollections(limit?: number, offset?: number): Promise<readonly SavedLocalCollection[]>;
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
