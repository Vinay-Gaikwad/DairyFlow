// Use the consuming app's React dispatcher for shared Zustand hooks.
import { create } from 'zustand';
import type { UserRole, UUID } from '@dairyflow/types';

export interface DairySession {
  dairyId: UUID;
  dairyName: string;
  dairyCode: string;
  userId: UUID;
  role: UserRole;
  userName?: string | undefined;
  dairyFooterMessage?: string | undefined;
  dairyTimezone?: string | undefined;
  billingMode?: 'TEN_DAY' | 'CUSTOM' | undefined;
}

interface SessionState {
  session: DairySession | null;
  setSession: (session: DairySession) => void;
  clearSession: () => void;
}

export const useDairySession = create<SessionState>((set) => ({
  session: null,
  setSession: (session) => set({ session }),
  clearSession: () => set({ session: null }),
}));
