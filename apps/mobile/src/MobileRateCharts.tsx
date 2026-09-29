import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import * as Network from 'expo-network';
import { AlertCircle, Check, RefreshCw, Settings2 } from 'lucide-react-native';
import type { RateChartVersionSnapshot } from '@dairyflow/database/local-store';
import type { DairySession } from '@dairyflow/shared';
import { dairyDateTimeToUtc, dairyLocalDate, dairyLocalTime, formatInr } from '@dairyflow/utils';
import { parseRateChartEntriesCsv } from '@dairyflow/validation';
import { getMobileStore } from './mobile-store';
import { refreshMobileRateCharts } from './mobile-sync';
import { supabase } from './supabase';

type RateBasis = RateChartVersionSnapshot['basis'];

const chartBases: readonly { basis: RateBasis; label: string; firstColumn: string }[] = [
  { basis: 'FAT', label: 'FAT', firstColumn: 'FAT,RATE\n3.0,30.00\n3.5,33.00\n4.0,36.00' },
  { basis: 'SNF', label: 'SNF', firstColumn: 'SNF,RATE\n8.0,28.00\n8.5,30.00\n9.0,32.00' },
  { basis: 'FAT_SNF', label: 'FAT + SNF', firstColumn: 'FAT,SNF,RATE\n3.0,8.0,30.00\n3.0,8.5,31.00\n3.5,8.0,32.00\n3.5,8.5,33.00' },
];

export function MobileRateCharts({ session }: { session: DairySession }) {
  const timezone = session.dairyTimezone ?? 'Asia/Kolkata';
  const canManage = session.role === 'OWNER' || session.role === 'MANAGER';
  const [versions, setVersions] = useState<readonly RateChartVersionSnapshot[]>([]);
  const [milkType, setMilkType] = useState('COW');
  const [basis, setBasis] = useState<RateBasis>('FAT');
  const [chartId, setChartId] = useState('');
  const [chartName, setChartName] = useState('');
  const [effectiveDate, setEffectiveDate] = useState(() => dairyLocalDate(new Date(), timezone));
  const [effectiveTime, setEffectiveTime] = useState(() => dairyLocalTime(new Date(), timezone));
  const [csv, setCsv] = useState(chartBases[0]?.firstColumn ?? 'FAT,RATE');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [online, setOnline] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const compatibleCharts = useMemo(() => {
    const names = new Map<string, string>();
    for (const item of versions) {
      if (item.milkType === milkType && item.basis === basis) names.set(item.chartId, item.chartName);
    }
    return [...names].map(([id, name]) => ({ id, name }));
  }, [basis, milkType, versions]);

  const loadLocal = useCallback(() => setVersions(getMobileStore().listRateChartVersions(1000)), []);

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const network = await Network.getNetworkStateAsync().catch(() => null);
      const connected = Boolean(network?.isConnected && network.isInternetReachable !== false);
      setOnline(connected);
      if (connected && supabase) await refreshMobileRateCharts(supabase, session);
      else if (connected && !supabase) throw new Error('Configure the dairy backend before refreshing rate charts.');
      loadLocal();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to refresh rate charts. Showing the saved local versions.');
      try { loadLocal(); } catch { setVersions([]); }
    } finally { setLoading(false); }
  }, [loadLocal, session]);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    const next = chartBases.find((item) => item.basis === basis)?.firstColumn;
    if (next) setCsv(next);
  }, [basis]);

  useEffect(() => { setChartId(''); }, [milkType, basis]);

  const publish = async () => {
    setError(''); setMessage('');
    const network = await Network.getNetworkStateAsync().catch(() => null);
    const connected = Boolean(network?.isConnected && network.isInternetReachable !== false);
    setOnline(connected);
    if (!connected || !supabase) { setError('Connect to the dairy backend to publish a rate chart.'); return; }
    if (!chartId && !chartName.trim()) { setError('Enter a name for the new rate chart.'); return; }
    let entries;
    let effectiveFrom: string;
    try {
      entries = parseRateChartEntriesCsv(basis, csv);
      effectiveFrom = dairyDateTimeToUtc(effectiveDate, effectiveTime, timezone);
      if (Date.parse(effectiveFrom) > Date.now()) throw new Error('The effective time cannot be in the future.');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Check the rate chart entries.');
      return;
    }

    setBusy(true);
    try {
      const { data, error: publishError } = await supabase.rpc('publish_rate_chart_version', {
        p_dairy_id: session.dairyId,
        p_chart_id: chartId || null,
        p_chart_name: chartName.trim() || compatibleCharts.find((chart) => chart.id === chartId)?.name || '',
        p_milk_type: milkType,
        p_basis: basis,
        p_effective_from: effectiveFrom,
        p_entries: entries,
      });
      if (publishError) {
        throw new Error(publishError.code === '42501'
          ? 'Only dairy owners and managers can publish rate charts.'
          : publishError.message || 'The rate chart could not be published.');
      }
      const result = data as { version?: number } | null;
      setMessage(`Published${result?.version ? ` as version ${result.version}` : ''}. This phone is refreshing its encrypted offline rate table.`);
      await load();
      setChartId(''); setChartName('');
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'The rate chart could not be published.'); }
    finally { setBusy(false); }
  };

  const matchingVersions = versions.filter((item) => item.milkType === milkType && item.basis === basis);
  return <View style={styles.panel}>
    <View style={styles.heading}><View style={styles.headingText}><Text style={styles.title}>Rate charts</Text><Text style={styles.subtitle}>Published versions are saved on this phone for offline collection calculations.</Text></View><Pressable accessibilityLabel="Refresh rate charts" disabled={loading || busy} onPress={() => void load()} style={styles.refresh}><RefreshCw color="#425ff0" size={17} /></Pressable></View>
    <View style={styles.connection}><View style={[styles.dot, online ? styles.onlineDot : styles.offlineDot]} /><Text style={styles.connectionText}>{online ? 'Internet available' : 'Offline · showing cached rate versions'}</Text></View>
    {error ? <View style={styles.error}><AlertCircle color="#ad4b4b" size={16} /><Text accessibilityRole="alert" style={styles.errorText}>{error}</Text></View> : null}
    {message ? <View style={styles.notice}><Check color="#287d55" size={15} /><Text accessibilityLiveRegion="polite" style={styles.noticeText}>{message}</Text></View> : null}
    {loading && !versions.length ? <View style={styles.loading}><ActivityIndicator color="#425ff0" /><Text style={styles.subtitle}>Loading encrypted rate table…</Text></View> : <>
      <View style={styles.filterTitle}><Text style={styles.sectionTitle}>Milk type</Text></View>
      <View style={styles.segmentRow}>{(['COW', 'BUFFALO'] as const).map((type) => <Pressable key={type} accessibilityRole="radio" accessibilityState={{ selected: milkType === type }} onPress={() => setMilkType(type)} style={[styles.segment, milkType === type && styles.segmentSelected]}><Text style={[styles.segmentText, milkType === type && styles.segmentTextSelected]}>{type === 'COW' ? 'Cow milk' : 'Buffalo milk'}</Text></Pressable>)}</View>
      <Text style={styles.sectionTitle}>Calculation basis</Text>
      <View style={styles.segmentRow}>{chartBases.map((item) => <Pressable key={item.basis} accessibilityRole="radio" accessibilityState={{ selected: basis === item.basis }} onPress={() => setBasis(item.basis)} style={[styles.segment, basis === item.basis && styles.segmentSelected]}><Text style={[styles.segmentText, basis === item.basis && styles.segmentTextSelected]}>{item.label}</Text></Pressable>)}</View>
      <Text style={styles.sectionTitle}>Chart versions · {milkType === 'COW' ? 'Cow' : 'Buffalo'} · {basis.replace('_', ' + ')}</Text>
      {matchingVersions.length ? matchingVersions.slice(0, 100).map((item) => <View key={item.id} style={styles.versionCard}>
        <View style={styles.versionTop}><View style={styles.versionName}><Text style={styles.chartNameText}>{item.chartName}</Text><Text style={styles.versionMeta}>Version {item.version} · {basis.replace('_', ' + ')} · {item.entries.length} rate row(s)</Text></View><Text style={[styles.status, item.active && !item.effectiveUntil ? styles.activeStatus : item.active ? styles.historyStatus : styles.inactiveStatus]}>{item.active ? item.effectiveUntil ? 'Historical' : 'Current' : 'Inactive'}</Text></View>
        <Text style={styles.versionMeta}>Effective {new Date(item.effectiveFrom).toLocaleString('en-IN', { timeZone: timezone })}{item.effectiveUntil ? ` · until ${new Date(item.effectiveUntil).toLocaleString('en-IN', { timeZone: timezone })}` : ''}</Text>
        <View style={styles.sampleEntries}>{item.entries.slice(0, 3).map((entry, index) => <Text key={`${item.id}-${index}`} style={styles.entryText}>{entry.fat ?? '—'}{entry.snf ? ` / ${entry.snf}` : ''} → {formatInr(entry.rate)}</Text>)}</View>
      </View>) : <View style={styles.empty}><Settings2 color="#8793a6" size={21} /><Text style={styles.emptyTitle}>No cached rate versions</Text><Text style={styles.subtitle}>{online ? 'Refresh the rate tables or publish a version below.' : 'Connect to load this dairy’s rate table for offline use.'}</Text></View>}
    </>}
    {canManage ? <View style={styles.form}>
      <Text style={styles.sectionTitle}>Publish a rate table</Text>
      <Text style={styles.formHint}>Published versions are immutable. Collections keep the version used when they were saved.</Text>
      <Text style={styles.label}>Milk type</Text>
      <View style={styles.segmentRow}>{(['COW', 'BUFFALO'] as const).map((type) => <Pressable key={type} onPress={() => setMilkType(type)} style={[styles.segment, milkType === type && styles.segmentSelected]}><Text style={[styles.segmentText, milkType === type && styles.segmentTextSelected]}>{type === 'COW' ? 'Cow' : 'Buffalo'}</Text></Pressable>)}</View>
      <Text style={styles.label}>Chart to version</Text>
      {compatibleCharts.map((chart) => <Pressable key={chart.id} accessibilityRole="radio" accessibilityState={{ selected: chartId === chart.id }} onPress={() => setChartId(chartId === chart.id ? '' : chart.id)} style={[styles.chartOption, chartId === chart.id && styles.chartOptionSelected]}><Text style={[styles.chartOptionText, chartId === chart.id && styles.chartOptionTextSelected]}>{chart.name}{versions.some((item) => item.chartId === chart.id && item.active) ? ' · active' : ''}</Text></Pressable>)}
      {!chartId ? <Field label="New chart name" value={chartName} onChangeText={setChartName} placeholder="e.g. Standard cow rates" maxLength={120} /> : null}
      <Field label="Effective date · YYYY-MM-DD" value={effectiveDate} onChangeText={setEffectiveDate} placeholder="YYYY-MM-DD" maxLength={10} />
      <Field label="Effective time · dairy local time HH:MM" value={effectiveTime} onChangeText={setEffectiveTime} placeholder="06:00" maxLength={5} />
      <Text style={styles.label}>Rate rows · CSV ({basis === 'FAT_SNF' ? 'FAT,SNF,RATE' : `${basis},RATE`})</Text>
      <TextInput accessibilityLabel="Rate rows CSV" value={csv} onChangeText={setCsv} multiline textAlignVertical="top" autoCapitalize="none" autoCorrect={false} spellCheck={false} style={styles.csv} />
      <Text style={styles.formHint}>FAT and SNF support up to 3 decimal places; rates support up to 4. Duplicate measurement points are rejected.</Text>
      <Pressable disabled={busy || !online} onPress={() => void publish()} style={[styles.publishButton, (busy || !online) && styles.disabled]}><Text style={styles.publishText}>{busy ? 'Publishing…' : 'Validate and publish'}</Text>{busy ? <ActivityIndicator color="#fff" size="small" /> : null}</Pressable>
      {!online ? <Text style={styles.formHint}>Publishing needs owner or manager access and a connection.</Text> : null}
    </View> : null}
  </View>;
}

function Field({ label, value, onChangeText, placeholder, maxLength = 64 }: {
  label: string; value: string; onChangeText: (value: string) => void; placeholder: string; maxLength?: number;
}) {
  return <View style={styles.field}><Text style={styles.label}>{label}</Text><TextInput accessibilityLabel={label} value={value} onChangeText={onChangeText} placeholder={placeholder} placeholderTextColor="#aab3c1" autoCapitalize="none" autoCorrect={false} maxLength={maxLength} style={styles.input} /></View>;
}

const styles = StyleSheet.create({
  panel: { padding: 15, borderRadius: 13, borderWidth: 1, borderColor: '#e8ecf2', backgroundColor: '#fff' },
  heading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  headingText: { flex: 1 },
  title: { color: '#202d45', fontSize: 16, fontWeight: '800' },
  subtitle: { color: '#8793a6', fontSize: 10, lineHeight: 15, marginTop: 5 },
  refresh: { minWidth: 42, minHeight: 42, alignItems: 'center', justifyContent: 'center', borderRadius: 9, backgroundColor: '#eef2ff' },
  connection: { minHeight: 38, flexDirection: 'row', alignItems: 'center', gap: 7, marginTop: 10, paddingHorizontal: 9, borderRadius: 8, backgroundColor: '#f7f8fb' },
  dot: { width: 7, height: 7, borderRadius: 5 },
  onlineDot: { backgroundColor: '#39b778' },
  offlineDot: { backgroundColor: '#d09b43' },
  connectionText: { color: '#64728a', fontSize: 9, fontWeight: '600' },
  error: { flexDirection: 'row', alignItems: 'flex-start', gap: 7, padding: 10, marginTop: 10, borderRadius: 8, backgroundColor: '#fff0ee' },
  errorText: { flex: 1, color: '#ad4b4b', fontSize: 10, lineHeight: 15 },
  notice: { flexDirection: 'row', alignItems: 'flex-start', gap: 7, padding: 9, marginTop: 9, borderRadius: 8, backgroundColor: '#eff8f2' },
  noticeText: { flex: 1, color: '#287d55', fontSize: 10, lineHeight: 15 },
  loading: { minHeight: 90, alignItems: 'center', justifyContent: 'center', gap: 8 },
  filterTitle: { marginTop: 12, marginBottom: 5 },
  sectionTitle: { color: '#334158', fontSize: 11, fontWeight: '800', marginTop: 8 },
  segmentRow: { flexDirection: 'row', gap: 7, marginTop: 6, marginBottom: 10 },
  segment: { flex: 1, minHeight: 39, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 5, borderWidth: 1, borderColor: '#dfe4ec', borderRadius: 8, backgroundColor: '#fff' },
  segmentSelected: { borderColor: '#5369d9', backgroundColor: '#eef2ff' },
  segmentText: { color: '#69768b', fontSize: 9, fontWeight: '600' },
  segmentTextSelected: { color: '#405dec' },
  versionCard: { paddingVertical: 11, borderBottomWidth: 1, borderBottomColor: '#edf0f5' },
  versionTop: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 },
  versionName: { flex: 1 },
  chartNameText: { color: '#354158', fontSize: 11, fontWeight: '800' },
  versionMeta: { color: '#7f8ba0', fontSize: 8, lineHeight: 13, marginTop: 4 },
  status: { overflow: 'hidden', paddingHorizontal: 7, paddingVertical: 4, borderRadius: 10, fontSize: 8, fontWeight: '800' },
  activeStatus: { color: '#32835a', backgroundColor: '#eff8f2' },
  historyStatus: { color: '#a7782f', backgroundColor: '#fff6e6' },
  inactiveStatus: { color: '#7f8ba0', backgroundColor: '#f0f2f5' },
  sampleEntries: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 6 },
  entryText: { color: '#46536a', fontSize: 8, paddingHorizontal: 6, paddingVertical: 4, borderRadius: 6, backgroundColor: '#f5f6f9' },
  empty: { minHeight: 120, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12 },
  emptyTitle: { color: '#39465c', fontSize: 11, fontWeight: '700', marginTop: 7 },
  form: { padding: 12, marginTop: 15, borderWidth: 1, borderColor: '#e6eaf1', borderRadius: 10, backgroundColor: '#fafbfe' },
  formHint: { color: '#8793a6', fontSize: 8, lineHeight: 13, marginTop: 7 },
  label: { color: '#56647b', fontSize: 9, fontWeight: '700', marginTop: 8, marginBottom: 5 },
  chartOption: { minHeight: 37, justifyContent: 'center', paddingHorizontal: 9, marginTop: 5, borderWidth: 1, borderColor: '#e1e6ee', borderRadius: 8, backgroundColor: '#fff' },
  chartOptionSelected: { borderColor: '#5369d9', backgroundColor: '#eef2ff' },
  chartOptionText: { color: '#64728a', fontSize: 9, fontWeight: '600' },
  chartOptionTextSelected: { color: '#405dec' },
  field: { marginTop: 4 },
  input: { minHeight: 40, borderRadius: 8, borderWidth: 1, borderColor: '#dfe4ec', paddingHorizontal: 9, color: '#1b263d', fontSize: 10, backgroundColor: '#fff' },
  csv: { minHeight: 150, borderRadius: 8, borderWidth: 1, borderColor: '#dfe4ec', padding: 10, color: '#1b263d', fontSize: 10, fontFamily: 'monospace', backgroundColor: '#fff' },
  publishButton: { minHeight: 43, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, marginTop: 12, borderRadius: 8, backgroundColor: '#365cf5' },
  publishText: { color: '#fff', fontSize: 10, fontWeight: '700' },
  disabled: { opacity: .5 },
});
