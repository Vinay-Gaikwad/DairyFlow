export type UUID = string;

export type MilkType = 'COW' | 'BUFFALO' | (string & {});
export type Shift = 'MORNING' | 'EVENING';
export type RateBasis = 'FAT' | 'SNF' | 'FAT_SNF';
export type UserRole = 'OWNER' | 'MANAGER' | 'OPERATOR';
export type SyncStatus =
  | 'LOCAL_ONLY'
  | 'PENDING'
  | 'SYNCING'
  | 'SYNCED'
  | 'CONFLICT'
  | 'FAILED';

export interface RateChartEntry {
  fat: string | null;
  snf: string | null;
  rate: string;
}

export interface RateChartVersion {
  id: UUID;
  chartId: UUID;
  version: number;
  basis: RateBasis;
  milkType: MilkType;
  entries: readonly RateChartEntry[];
}

export interface CollectionAmountsInput {
  quantityLiters: string;
  rate: string;
  bonus: string;
  reduction: string;
  loanRecovery: string;
  otherAdjustment: string;
}

export interface CollectionAmounts {
  grossAmount: string;
  netAmount: string;
}

export interface CollectionCommand {
  id: UUID;
  idempotencyKey: UUID;
  dairyId: UUID;
  customerId: UUID;
  deviceId: UUID;
  rateChartId: UUID;
  rateChartVersionId: UUID;
  rateChartVersion: number;
  collectionDate: string;
  collectionTime: string;
  shift: Shift;
  milkType: MilkType;
  quantityLiters: string;
  fat: string;
  snf: string | null;
  clr: string | null;
  rate: string;
  grossAmount: string;
  bonus: string;
  reduction: string;
  loanRecovery: string;
  otherAdjustment: string;
  netAmount: string;
  receiptNumber: string;
}
