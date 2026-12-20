import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import { LocalizedText as Text } from './localization';
import * as Network from 'expo-network';
import { AlertCircle, CheckCircle2, RefreshCw, Wifi, WifiOff } from 'lucide-react-native';
import type { LocalSyncStatus } from '@dairyflow/database/local-store';
import type { DairySession } from '@dairyflow/shared';
import { formatInr } from '@dairyflow/utils';
import { getMobileStore } from './mobile-store';
import { syncMobileOutbox } from './mobile-sync';
import { supabase } from './supabase';

export function MobileSyncStatus({ session }: { session: DairySession }) {
  const [status, setStatus] = useState<LocalSyncStatus | null>(null);
  const [online, setOnline] = useState(false);
  const [loading, setLoading] = useState(true);
  const [working, setWorking] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    try {
      const network = await Network.getNetworkStateAsync().catch(() => null);
      setOnline(Boolean(network?.isConnected && network.isInternetReachable !== false));
      setStatus(getMobileStore().getSyncStatus());
      setError('');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to read this phone’s sync queue.');
      setStatus(null);
    } finally { setLoading(false); }
  }, [session.dairyId, session.userId]);

  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 15_000);
    return () => clearInterval(timer);
  }, [load]);

  const syncNow = async () => {
    setWorking('sync'); setError(''); setNotice('');
    try {
      const network = await Network.getNetworkStateAsync().catch(() => null);
      const connected = Boolean(network?.isConnected && network.isInternetReachable !== false);
      setOnline(connected);
      if (!connected) throw new Error('You are offline. Collections will sync automatically when the connection returns.');
      if (!supabase) throw new Error('Configure the dairy backend before syncing this phone.');
      const result = await syncMobileOutbox(supabase);
      setNotice(`${result.synced} collection(s) synced · ${result.conflicts} need review · ${result.retrying} will retry.`);
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Sync could not be started.');
      await load();
    } finally { setWorking(''); }
  };

  const retryConflict = async (operationId: string) => {
    setWorking(operationId); setError(''); setNotice('');
    try {
      await getMobileStore().scheduleRetry(operationId, 'USER_RETRY', 'Retry requested from Sync status.', new Date().toISOString());
      const network = await Network.getNetworkStateAsync().catch(() => null);
      const connected = Boolean(network?.isConnected && network.isInternetReachable !== false);
      setOnline(connected);
      if (supabase && connected) {
        const result = await syncMobileOutbox(supabase);
        setNotice(`${result.synced} synced · ${result.conflicts} still need review · ${result.retrying} will retry.`);
      } else {
        setNotice('Retry is queued on this phone and will run when the connection returns.');
      }
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'The collection could not be scheduled for retry.');
    } finally { setWorking(''); }
  };

  return <View style={styles.panel}>
    <View style={styles.heading}><View style={styles.headingText}><Text style={styles.title}>Sync status</Text><Text style={styles.subtitle}>This phone’s encrypted collection queue and server acknowledgements.</Text></View><Pressable accessibilityLabel="Refresh sync status" disabled={loading || Boolean(working)} onPress={() => void load()} style={styles.refresh}><RefreshCw color="#425ff0" size={17} /></Pressable></View>
    <View style={styles.connection}><View style={[styles.dot, online ? styles.onlineDot : styles.offlineDot]} />{online ? <Wifi color="#32835a" size={16} /> : <WifiOff color="#a7782f" size={16} />}<Text style={styles.connectionText}>{online ? 'Internet available' : 'Offline or server unreachable'}</Text></View>
    {error ? <View style={styles.error}><AlertCircle color="#ad4b4b" size={16} /><Text style={styles.errorText}>{error}</Text></View> : null}
    {notice ? <View style={styles.notice}><CheckCircle2 color="#287d55" size={16} /><Text style={styles.noticeText}>{notice}</Text></View> : null}
    {loading && !status ? <View style={styles.loading}><ActivityIndicator color="#425ff0" /><Text style={styles.subtitle}>Reading local queue…</Text></View> : status ? <>
      <View style={styles.metricGrid}>
        <Metric label="Pending" value={status.pendingCount} tone="amber" />
        <Metric label="Syncing" value={status.syncingCount} tone="blue" />
        <Metric label="Retry scheduled" value={status.retryCount} tone="amber" />
        <Metric label="Needs review" value={status.conflictCount} tone="red" />
        <Metric label="Synced" value={status.syncedCount} tone="green" />
      </View>
      <Text style={styles.lastSync}>Last server acknowledgement: {status.lastSyncedAt ? new Date(status.lastSyncedAt).toLocaleString() : 'None yet'}</Text>
      <Pressable disabled={loading || Boolean(working)} onPress={() => void syncNow()} style={[styles.syncButton, (loading || Boolean(working)) && styles.disabled]}><RefreshCw color="#fff" size={16} /><Text style={styles.syncButtonText}>{working === 'sync' ? 'Syncing…' : 'Sync next batch'}</Text></Pressable>
      <View style={styles.conflictHeading}><Text style={styles.sectionTitle}>Collections needing review</Text><Text style={styles.subtitle}>Retry only after checking the server reason.</Text></View>
      {status.conflicts.length ? status.conflicts.map((issue) => <View key={issue.operationId} style={styles.conflict}>
        <View style={styles.conflictTop}><View style={styles.conflictIdentity}><Text style={styles.receipt}>{issue.receiptNumber.slice(-14)}</Text><Text style={styles.customer}>{issue.customerCode} · {issue.customerName}</Text></View><Text style={styles.amount}>{formatInr(issue.netAmount)}</Text></View>
        <Text style={styles.reason}>{issue.message ?? issue.errorCode ?? 'The server could not accept this entry.'}</Text>
        <Text style={styles.attempts}>Attempts: {issue.attemptCount}</Text>
        <Pressable disabled={Boolean(working)} onPress={() => void retryConflict(issue.operationId)} style={[styles.retryButton, Boolean(working) && styles.disabled]}><RefreshCw color="#405dec" size={14} /><Text style={styles.retryText}>{working === issue.operationId ? 'Scheduling…' : 'Retry this collection'}</Text></Pressable>
      </View>) : <Text style={styles.empty}>No collection conflicts need review.</Text>}
    </> : <View style={styles.loading}><Text style={styles.subtitle}>Sync queue is unavailable.</Text></View>}
  </View>;
}

function Metric({ label, value, tone }: { label: string; value: number; tone: 'amber' | 'blue' | 'red' | 'green' }) {
  return <View style={styles.metric}><Text style={styles.metricLabel}>{label}</Text><Text style={[styles.metricValue, styles[tone]]}>{value}</Text></View>;
}

const styles = StyleSheet.create({
  panel: { padding: 15, borderRadius: 13, borderWidth: 1, borderColor: '#e8ecf2', backgroundColor: '#fff' },
  heading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 9 },
  headingText: { flex: 1 },
  title: { color: '#202d45', fontSize: 16, fontWeight: '800' },
  subtitle: { color: '#8793a6', fontSize: 10, lineHeight: 15, marginTop: 5 },
  refresh: { minWidth: 40, minHeight: 40, alignItems: 'center', justifyContent: 'center', borderRadius: 9, backgroundColor: '#eef2ff' },
  connection: { minHeight: 42, flexDirection: 'row', alignItems: 'center', gap: 7, marginTop: 12, paddingHorizontal: 10, borderRadius: 9, backgroundColor: '#f7f8fb' },
  dot: { width: 7, height: 7, borderRadius: 5 },
  onlineDot: { backgroundColor: '#39b778' },
  offlineDot: { backgroundColor: '#d09b43' },
  connectionText: { color: '#64728a', fontSize: 10, fontWeight: '600' },
  error: { flexDirection: 'row', alignItems: 'flex-start', gap: 7, padding: 10, marginTop: 10, borderRadius: 8, backgroundColor: '#fff0ee' },
  errorText: { flex: 1, color: '#ad4b4b', fontSize: 10, lineHeight: 15 },
  notice: { flexDirection: 'row', alignItems: 'flex-start', gap: 7, padding: 10, marginTop: 10, borderRadius: 8, backgroundColor: '#eff8f2' },
  noticeText: { flex: 1, color: '#287d55', fontSize: 10, lineHeight: 15 },
  loading: { minHeight: 100, alignItems: 'center', justifyContent: 'center', gap: 8 },
  metricGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 7, marginTop: 12 },
  metric: { minWidth: '30%', flexGrow: 1, padding: 10, borderWidth: 1, borderColor: '#e8ecf2', borderRadius: 9, backgroundColor: '#fff' },
  metricLabel: { color: '#8793a6', fontSize: 9 },
  metricValue: { marginTop: 7, fontSize: 18, fontWeight: '800' },
  amber: { color: '#a7782f' },
  blue: { color: '#4563ed' },
  red: { color: '#ad4b4b' },
  green: { color: '#32835a' },
  lastSync: { color: '#7f8ba0', fontSize: 9, marginTop: 11 },
  syncButton: { minHeight: 45, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, marginTop: 13, borderRadius: 9, backgroundColor: '#365cf5' },
  syncButtonText: { color: '#fff', fontSize: 11, fontWeight: '700' },
  disabled: { opacity: .55 },
  conflictHeading: { marginTop: 19, marginBottom: 6 },
  sectionTitle: { color: '#334158', fontSize: 12, fontWeight: '800' },
  conflict: { paddingVertical: 12, borderTopWidth: 1, borderTopColor: '#edf0f5' },
  conflictTop: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 },
  conflictIdentity: { flex: 1 },
  receipt: { color: '#354158', fontSize: 11, fontWeight: '800' },
  customer: { color: '#7f8ba0', fontSize: 9, marginTop: 3 },
  amount: { color: '#2e3c54', fontSize: 11, fontWeight: '800' },
  reason: { color: '#a94f46', fontSize: 10, lineHeight: 15, marginTop: 7 },
  attempts: { color: '#9aa4b2', fontSize: 8, marginTop: 4 },
  retryButton: { minHeight: 39, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7, marginTop: 8, borderRadius: 8, backgroundColor: '#eef2ff' },
  retryText: { color: '#405dec', fontSize: 10, fontWeight: '700' },
  empty: { color: '#8793a6', fontSize: 10, paddingVertical: 12 },
});
