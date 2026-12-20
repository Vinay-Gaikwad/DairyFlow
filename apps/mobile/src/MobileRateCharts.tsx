import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator, Alert, Pressable, StyleSheet, View } from 'react-native';
import { LocalizedText as Text, LocalizedInput as TextInput } from './localization';
import * as Network from 'expo-network';
import {
  AlertCircle,
  Check,
  Pencil,
  Plus,
  RefreshCw,
  Save,
  Settings2,
  Trash2,
  X,
} from 'lucide-react-native';
import type { RateChartVersionSnapshot } from '@dairyflow/database/local-store';
import type { DairySession } from '@dairyflow/shared';
import { formatInr } from '@dairyflow/utils';
import { parseRateChartEntriesCsv } from '@dairyflow/validation';
import { getMobileStore } from './mobile-store';
import { refreshMobileRateCharts } from './mobile-sync';
import { supabase } from './supabase';

type RateBasis = RateChartVersionSnapshot['basis'];
type RateEntryDraft = { fat: string; snf: string; rate: string };
type RateSlot = { milkType: 'COW' | 'BUFFALO'; basis: RateBasis; title: string };

const RATE_SLOTS: readonly RateSlot[] = [
  { milkType: 'COW', basis: 'FAT', title: 'Cow · FAT' },
  { milkType: 'BUFFALO', basis: 'FAT', title: 'Buffalo · FAT' },
  { milkType: 'COW', basis: 'SNF', title: 'Cow · SNF' },
  { milkType: 'BUFFALO', basis: 'SNF', title: 'Buffalo · SNF' },
  { milkType: 'COW', basis: 'FAT_SNF', title: 'Cow · FAT + SNF' },
  { milkType: 'BUFFALO', basis: 'FAT_SNF', title: 'Buffalo · FAT + SNF' },
];

const emptyRateEntry = (): RateEntryDraft => ({ fat: '', snf: '', rate: '' });
const slotKey = (slot: RateSlot) => `${slot.milkType}:${slot.basis}`;

export function MobileRateCharts({ session }: { session: DairySession }) {
  const canManage = session.role === 'OWNER' || session.role === 'MANAGER';
  const [versions, setVersions] = useState<readonly RateChartVersionSnapshot[]>([]);
  const [selectedKey, setSelectedKey] = useState(slotKey(RATE_SLOTS[0]!));
  const [entries, setEntries] = useState<RateEntryDraft[]>([emptyRateEntry()]);
  const [editing, setEditing] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [online, setOnline] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const selectedSlot = RATE_SLOTS.find((slot) => slotKey(slot) === selectedKey) ?? RATE_SLOTS[0]!;
  const versionsForSlot = useMemo(
    () =>
      versions.filter(
        (item) => item.milkType === selectedSlot.milkType && item.basis === selectedSlot.basis,
      ),
    [selectedSlot, versions],
  );
  const currentVersion = useMemo(
    () =>
      versionsForSlot
        .filter((item) => item.active && item.effectiveUntil === null)
        .sort((a, b) => b.version - a.version)[0] ?? null,
    [versionsForSlot],
  );
  const configuredCount = useMemo(
    () =>
      RATE_SLOTS.filter((slot) =>
        versions.some(
          (item) =>
            item.milkType === slot.milkType &&
            item.basis === slot.basis &&
            item.active &&
            item.effectiveUntil === null,
        ),
      ).length,
    [versions],
  );
  const visibleFields: (keyof RateEntryDraft)[] =
    selectedSlot.basis === 'FAT'
      ? ['fat', 'rate']
      : selectedSlot.basis === 'SNF'
        ? ['snf', 'rate']
        : ['fat', 'snf', 'rate'];
  const fieldTitles: Record<keyof RateEntryDraft, string> = {
    fat: 'FAT (%)',
    snf: 'SNF (%)',
    rate: 'Rate (₹ / L)',
  };

  const loadLocal = useCallback(
    () => setVersions(getMobileStore().listRateChartVersions(2000)),
    [],
  );
  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const network = await Network.getNetworkStateAsync().catch(() => null);
      const connected = Boolean(network?.isConnected && network.isInternetReachable !== false);
      setOnline(connected);
      if (connected && supabase) await refreshMobileRateCharts(supabase, session);
      else if (connected && !supabase)
        throw new Error('Configure the dairy backend before refreshing rate charts.');
      loadLocal();
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : 'Unable to refresh rate charts. Showing the saved local versions.',
      );
      try {
        loadLocal();
      } catch {
        setVersions([]);
      }
    } finally {
      setLoading(false);
    }
  }, [loadLocal, session]);

  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    setEditing(false);
    setEntries([emptyRateEntry()]);
    setError('');
    setMessage('');
  }, [selectedKey]);

  const beginEdit = () => {
    setError('');
    setMessage('');
    const savedEntries =
      currentVersion?.entries.map((entry) => ({
        fat: entry.fat === null ? '' : String(entry.fat),
        snf: entry.snf === null ? '' : String(entry.snf),
        rate: String(entry.rate),
      })) ?? [];
    setEntries(savedEntries.length ? savedEntries : [emptyRateEntry()]);
    setEditing(true);
  };

  const updateEntry = (rowIndex: number, field: keyof RateEntryDraft, value: string) => {
    setEntries((current) =>
      current.map((row, index) => (index === rowIndex ? { ...row, [field]: value } : row)),
    );
  };

  const publish = async () => {
    setError('');
    setMessage('');
    const network = await Network.getNetworkStateAsync().catch(() => null);
    const connected = Boolean(network?.isConnected && network.isInternetReachable !== false);
    setOnline(connected);
    if (!connected || !supabase) {
      setError('Connect to the dairy backend to publish a rate chart.');
      return;
    }
    let parsedEntries;
    try {
      const header =
        selectedSlot.basis === 'FAT'
          ? 'FAT,RATE'
          : selectedSlot.basis === 'SNF'
            ? 'SNF,RATE'
            : 'FAT,SNF,RATE';
      const rows = entries
        .map((row) =>
          selectedSlot.basis === 'FAT'
            ? [row.fat, row.rate]
            : selectedSlot.basis === 'SNF'
              ? [row.snf, row.rate]
              : [row.fat, row.snf, row.rate],
        )
        .filter((row) => row.some((value) => value.trim().length > 0))
        .map((row) => row.join(','));
      if (!rows.length) throw new Error('Add at least one rate row.');
      try {
        parsedEntries = parseRateChartEntriesCsv(selectedSlot.basis, [header, ...rows].join('\n'));
      } catch (reason) {
        if (!(reason instanceof Error)) throw reason;
        throw new Error(reason.message.replace(/CSV header|CSV row/gi, 'table row'));
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Check the rate rows and try again.');
      return;
    }

    setBusy(true);
    try {
      const { data, error: publishError } = await supabase.rpc('publish_rate_chart_version_now', {
        p_dairy_id: session.dairyId,
        p_chart_id: currentVersion?.chartId ?? null,
        p_chart_name: currentVersion?.chartName || selectedSlot.title,
        p_milk_type: selectedSlot.milkType,
        p_basis: selectedSlot.basis,
        p_entries: parsedEntries,
      });
      if (publishError)
        throw new Error(publishError.message || 'The rate chart could not be published.');
      const result = data as { version?: number } | null;
      setEditing(false);
      setEntries([emptyRateEntry()]);
      setMessage(
        `${selectedSlot.title} rates saved and published${result?.version ? ` as version ${result.version}` : ''}. They stay active until you publish a change.`,
      );
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'The rate chart could not be published.');
    } finally {
      setBusy(false);
    }
  };

  const deleteCurrent = () => {
    if (!currentVersion) return;
    Alert.alert(
      'Delete rate chart?',
      `Delete ${selectedSlot.title}? Past collection records keep their saved rate. New collections in this slot need another published chart.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: () => {
            void archiveCurrent();
          },
        },
      ],
    );
  };

  const archiveCurrent = async () => {
    if (!supabase || !online || !currentVersion) {
      setError('Connect to the dairy backend to delete a rate chart.');
      return;
    }
    setError('');
    setMessage('');
    setBusy(true);
    try {
      const { data, error: archiveError } = await supabase
        .from('rate_charts')
        .update({
          active: false,
          archived_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq('id', currentVersion.chartId)
        .eq('dairy_id', session.dairyId)
        .is('archived_at', null)
        .select('id')
        .maybeSingle();
      if (archiveError)
        throw new Error(archiveError.message || 'The rate chart could not be deleted.');
      if (!data)
        throw new Error(
          'This rate chart was already deleted or is no longer available. Refresh the list and try again.',
        );
      setEditing(false);
      setMessage(
        `${selectedSlot.title} rate chart was deleted. Past collection records retain their saved rates.`,
      );
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'The rate chart could not be deleted.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={styles.panel}>
      <View style={styles.heading}>
        <View style={styles.headingText}>
          <Text style={styles.title}>Rate charts</Text>
          <Text style={styles.subtitle}>
            Configure six cow and buffalo charts. Published rates stay active until changed.
          </Text>
        </View>
        <Pressable
          accessibilityLabel="Refresh rate charts"
          disabled={loading || busy}
          onPress={() => void load()}
          style={styles.refresh}
        >
          <RefreshCw color="#425ff0" size={17} />
        </Pressable>
      </View>
      <View style={styles.connection}>
        <View style={[styles.dot, online ? styles.onlineDot : styles.offlineDot]} />
        <Text style={styles.connectionText}>
          {online ? 'Internet available' : 'Offline · showing cached rate versions'}
        </Text>
      </View>
      {error ? (
        <View style={styles.error}>
          <AlertCircle color="#ad4b4b" size={16} />
          <Text accessibilityRole="alert" style={styles.errorText}>
            {error}
          </Text>
        </View>
      ) : null}
      {message ? (
        <View style={styles.notice}>
          <Check color="#287d55" size={15} />
          <Text accessibilityLiveRegion="polite" style={styles.noticeText}>
            {message}
          </Text>
        </View>
      ) : null}
      <Text style={styles.slotCount}>{configuredCount} of 6 charts configured</Text>
      <View style={styles.slotList}>
        {RATE_SLOTS.map((slot) => {
          const selected = slotKey(slot) === selectedKey;
          const configured = versions.some(
            (item) =>
              item.milkType === slot.milkType &&
              item.basis === slot.basis &&
              item.active &&
              item.effectiveUntil === null,
          );
          return (
            <Pressable
              key={slotKey(slot)}
              accessibilityRole="radio"
              accessibilityState={{ selected }}
              onPress={() => setSelectedKey(slotKey(slot))}
              style={[styles.slotButton, selected && styles.slotButtonSelected]}
            >
              <View style={styles.slotCopy}>
                <Text style={[styles.slotTitle, selected && styles.slotTitleSelected]}>
                  {slot.title}
                </Text>
                <Text style={styles.slotMeta}>
                  {configured ? 'Published · remains active until changed' : 'Not set up'}
                </Text>
              </View>
              <View
                style={[styles.slotDot, configured ? styles.slotDotGood : styles.slotDotEmpty]}
              />
            </Pressable>
          );
        })}
      </View>
      <View style={styles.currentCard}>
        <Text style={styles.sectionTitle}>{selectedSlot.title}</Text>
        {currentVersion ? (
          <>
            <View style={styles.versionTop}>
              <View style={styles.versionName}>
                <Text style={styles.chartNameText}>{currentVersion.chartName}</Text>
                <Text style={styles.versionMeta}>
                  Current · version {currentVersion.version} · {currentVersion.entries.length} rate
                  row(s)
                </Text>
              </View>
              <Text style={[styles.status, styles.activeStatus]}>Active</Text>
            </View>
            {canManage ? (
              <View style={styles.actionRow}>
                <Pressable
                  disabled={busy || loading || !online}
                  onPress={beginEdit}
                  style={[styles.actionButton, (!online || busy) && styles.disabled]}
                >
                  <Pencil color="#425ff0" size={15} />
                  <Text style={styles.actionText}>Edit rates</Text>
                </Pressable>
                <Pressable
                  disabled={busy || loading || !online}
                  onPress={deleteCurrent}
                  style={[
                    styles.actionButton,
                    styles.deleteButton,
                    (!online || busy) && styles.disabled,
                  ]}
                >
                  <Trash2 color="#bf4c4c" size={15} />
                  <Text style={styles.deleteText}>Delete</Text>
                </Pressable>
              </View>
            ) : null}
          </>
        ) : (
          <>
            <Text style={styles.subtitle}>
              No published chart for this slot yet. Add a structured rate table to start using it in
              collection.
            </Text>
            {canManage ? (
              <Pressable
                disabled={busy || loading || !online}
                onPress={beginEdit}
                style={[
                  styles.actionButton,
                  styles.createButton,
                  (!online || busy) && styles.disabled,
                ]}
              >
                <Plus color="#425ff0" size={16} />
                <Text style={styles.actionText}>Set up this chart</Text>
              </Pressable>
            ) : null}
          </>
        )}
      </View>

      {editing && canManage ? (
        <View style={styles.form}>
          <View style={styles.formHeading}>
            <View style={styles.headingText}>
              <Text style={styles.formTitle}>
                {currentVersion ? 'Edit and publish rates' : 'Set up rate table'}
              </Text>
              <Text style={styles.formHint}>
                Published rates apply to collections until you publish a change. Earlier saved
                collections keep their original rates.
              </Text>
            </View>
            <Pressable
              accessibilityLabel="Close rate editor"
              disabled={busy}
              onPress={() => setEditing(false)}
              style={styles.close}
            >
              <X color="#68768a" size={17} />
            </Pressable>
          </View>
          <Text style={styles.formHint}>
            This version starts when you publish and remains active until another version is
            published. FAT/SNF support up to 3 decimals; rates support up to 4.
          </Text>
          <View style={styles.rateTable}>
            <View style={styles.rateHeader}>
              {visibleFields.map((field) => (
                <Text key={field} style={[styles.rateCell, styles.rateHeaderText]}>
                  {fieldTitles[field]}
                </Text>
              ))}
              <Text style={[styles.rateCell, styles.removeColumn]} />{' '}
            </View>
            {entries.map((row, rowIndex) => (
              <View key={rowIndex} style={styles.rateRow}>
                {visibleFields.map((field) => (
                  <View key={field} style={styles.rateCell}>
                    <TextInput
                      accessibilityLabel={`${fieldTitles[field]} row ${rowIndex + 1}`}
                      value={row[field]}
                      onChangeText={(value) => updateEntry(rowIndex, field, value)}
                      keyboardType="decimal-pad"
                      placeholder={field === 'rate' ? '0.0000' : '0.000'}
                      placeholderTextColor="#aab3c1"
                      style={styles.rateInput}
                    />
                  </View>
                ))}
                <View style={[styles.rateCell, styles.removeColumn]}>
                  <Pressable
                    accessibilityLabel={`Remove rate row ${rowIndex + 1}`}
                    disabled={entries.length <= 1 || busy}
                    onPress={() =>
                      setEntries((current) => current.filter((_, index) => index !== rowIndex))
                    }
                    style={styles.removeButton}
                  >
                    <Trash2 color="#9a5360" size={14} />
                  </Pressable>
                </View>
              </View>
            ))}
          </View>
          <Pressable
            disabled={busy}
            onPress={() => setEntries((current) => [...current, emptyRateEntry()])}
            style={styles.addRow}
          >
            <Plus color="#425ff0" size={15} />
            <Text style={styles.actionText}>Add row</Text>
          </Pressable>
          <Pressable
            disabled={busy || !online}
            onPress={() => void publish()}
            style={[styles.publishButton, (busy || !online) && styles.disabled]}
          >
            {busy ? (
              <ActivityIndicator color="#fff" size="small" />
            ) : (
              <Save color="#fff" size={16} />
            )}
            <Text style={styles.publishText}>
              {busy ? 'Publishing…' : 'Save and publish rates'}
            </Text>
          </Pressable>
          {!online ? (
            <Text style={styles.formHint}>
              Publishing needs internet and owner or manager access.
            </Text>
          ) : null}
        </View>
      ) : null}

      <Text style={styles.sectionTitle}>Version history · {selectedSlot.title}</Text>
      {loading && !versions.length ? (
        <View style={styles.loading}>
          <ActivityIndicator color="#425ff0" />
          <Text style={styles.subtitle}>Loading saved rate versions…</Text>
        </View>
      ) : versionsForSlot.length ? (
        versionsForSlot.slice(0, 25).map((item) => (
          <View key={item.id} style={styles.historyCard}>
            <View style={styles.versionTop}>
              <View style={styles.versionName}>
                <Text style={styles.chartNameText}>
                  {item.chartName} · Version {item.version}
                </Text>
                <Text style={styles.versionMeta}>
                  {item.entries.length} rate row(s) ·{' '}
                  {item.effectiveUntil ? 'Historical' : item.active ? 'Current' : 'Inactive'}
                </Text>
              </View>
              <Text
                style={[
                  styles.status,
                  item.active && !item.effectiveUntil
                    ? styles.activeStatus
                    : item.active
                      ? styles.historyStatus
                      : styles.inactiveStatus,
                ]}
              >
                {item.active ? (item.effectiveUntil ? 'Past rates' : 'Current') : 'Inactive'}
              </Text>
            </View>
            <View style={styles.sampleEntries}>
              {item.entries.slice(0, 3).map((entry, index) => (
                <Text key={`${item.id}-${index}`} style={styles.entryText}>
                  {entry.fat ?? '—'}
                  {entry.snf !== null ? ` / ${entry.snf}` : ''} → {formatInr(entry.rate)}
                </Text>
              ))}
            </View>
          </View>
        ))
      ) : (
        <View style={styles.empty}>
          <Settings2 color="#8793a6" size={21} />
          <Text style={styles.emptyTitle}>No rate versions</Text>
          <Text style={styles.subtitle}>
            {online
              ? 'Set up a chart above to start pricing milk collections.'
              : 'Connect to load this dairy’s rate table.'}
          </Text>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  panel: {
    padding: 15,
    borderRadius: 13,
    borderWidth: 1,
    borderColor: '#e8ecf2',
    backgroundColor: '#fff',
  },
  heading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  headingText: { flex: 1 },
  title: { color: '#202d45', fontSize: 16, fontWeight: '800' },
  subtitle: { color: '#8793a6', fontSize: 10, lineHeight: 15, marginTop: 5 },
  refresh: {
    minWidth: 42,
    minHeight: 42,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 9,
    backgroundColor: '#eef2ff',
  },
  connection: {
    minHeight: 38,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    marginTop: 10,
    paddingHorizontal: 9,
    borderRadius: 8,
    backgroundColor: '#f7f8fb',
  },
  dot: { width: 7, height: 7, borderRadius: 5 },
  onlineDot: { backgroundColor: '#39b778' },
  offlineDot: { backgroundColor: '#d09b43' },
  connectionText: { color: '#64728a', fontSize: 9, fontWeight: '600' },
  error: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 7,
    padding: 10,
    marginTop: 10,
    borderRadius: 8,
    backgroundColor: '#fff0ee',
  },
  errorText: { flex: 1, color: '#ad4b4b', fontSize: 10, lineHeight: 15 },
  notice: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 7,
    padding: 9,
    marginTop: 9,
    borderRadius: 8,
    backgroundColor: '#eff8f2',
  },
  noticeText: { flex: 1, color: '#287d55', fontSize: 10, lineHeight: 15 },
  slotCount: { color: '#718097', fontSize: 9, fontWeight: '700', marginTop: 13, marginBottom: 7 },
  slotList: { gap: 6 },
  slotButton: {
    minHeight: 51,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingHorizontal: 10,
    borderWidth: 1,
    borderColor: '#e6eaf1',
    borderRadius: 9,
    backgroundColor: '#fff',
  },
  slotButtonSelected: { borderColor: '#697cf2', backgroundColor: '#f4f6ff' },
  slotCopy: { flex: 1 },
  slotTitle: { color: '#425069', fontSize: 10, fontWeight: '800' },
  slotTitleSelected: { color: '#405dec' },
  slotMeta: { color: '#8793a6', fontSize: 8, marginTop: 3 },
  slotDot: { width: 8, height: 8, borderRadius: 5 },
  slotDotGood: { backgroundColor: '#39b778' },
  slotDotEmpty: { backgroundColor: '#c6ceda' },
  currentCard: {
    padding: 11,
    marginTop: 12,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: '#e8ecf2',
    backgroundColor: '#fafbfe',
  },
  sectionTitle: { color: '#334158', fontSize: 11, fontWeight: '800', marginTop: 12 },
  fieldLabel: { color: '#56647b', fontSize: 9, fontWeight: '700', marginBottom: 5 },
  versionTop: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 8,
    marginTop: 6,
  },
  versionName: { flex: 1 },
  chartNameText: { color: '#354158', fontSize: 10, fontWeight: '800' },
  versionMeta: { color: '#7f8ba0', fontSize: 8, lineHeight: 13, marginTop: 4 },
  status: {
    overflow: 'hidden',
    paddingHorizontal: 7,
    paddingVertical: 4,
    borderRadius: 10,
    fontSize: 8,
    fontWeight: '800',
  },
  activeStatus: { color: '#32835a', backgroundColor: '#eff8f2' },
  historyStatus: { color: '#a7782f', backgroundColor: '#fff6e6' },
  inactiveStatus: { color: '#7f8ba0', backgroundColor: '#f0f2f5' },
  actionRow: { flexDirection: 'row', gap: 8, marginTop: 10 },
  actionButton: {
    minHeight: 39,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 11,
    borderWidth: 1,
    borderColor: '#dfe5ef',
    borderRadius: 8,
    backgroundColor: '#fff',
  },
  actionText: { color: '#405dec', fontSize: 9, fontWeight: '700' },
  deleteButton: { borderColor: '#f0d6d6' },
  deleteText: { color: '#bf4c4c', fontSize: 9, fontWeight: '700' },
  createButton: { alignSelf: 'flex-start', marginTop: 10 },
  form: {
    padding: 11,
    marginTop: 12,
    borderWidth: 1,
    borderColor: '#e6eaf1',
    borderRadius: 10,
    backgroundColor: '#fafbfe',
  },
  formHeading: { flexDirection: 'row', alignItems: 'flex-start', gap: 6 },
  formTitle: { color: '#334158', fontSize: 11, fontWeight: '800' },
  formHint: { color: '#8793a6', fontSize: 8, lineHeight: 13, marginTop: 6 },
  close: {
    minWidth: 32,
    minHeight: 32,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 7,
    backgroundColor: '#f0f2f6',
  },
  rateTable: {
    marginTop: 8,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: '#e4e8ef',
    borderRadius: 8,
    backgroundColor: '#fff',
  },
  rateHeader: {
    minHeight: 34,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#f5f7fb',
  },
  rateHeaderText: { color: '#687891', fontSize: 8, fontWeight: '800' },
  rateRow: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    borderTopWidth: 1,
    borderTopColor: '#edf0f5',
  },
  rateCell: { flex: 1, paddingHorizontal: 4 },
  rateInput: {
    minHeight: 38,
    paddingHorizontal: 7,
    borderWidth: 1,
    borderColor: '#e1e6ee',
    borderRadius: 6,
    color: '#1b263d',
    fontSize: 10,
    textAlign: 'right',
  },
  removeColumn: { flex: 0, width: 36, alignItems: 'center' },
  removeButton: { width: 31, height: 34, alignItems: 'center', justifyContent: 'center' },
  addRow: {
    minHeight: 37,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    alignSelf: 'flex-start',
    paddingHorizontal: 8,
  },
  publishButton: {
    minHeight: 43,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginTop: 8,
    borderRadius: 8,
    backgroundColor: '#365cf5',
  },
  publishText: { color: '#fff', fontSize: 10, fontWeight: '700' },
  disabled: { opacity: 0.5 },
  historyCard: { paddingVertical: 9, borderBottomWidth: 1, borderBottomColor: '#edf0f5' },
  sampleEntries: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 6 },
  entryText: {
    color: '#46536a',
    fontSize: 8,
    paddingHorizontal: 6,
    paddingVertical: 4,
    borderRadius: 6,
    backgroundColor: '#f5f6f9',
  },
  loading: { minHeight: 90, alignItems: 'center', justifyContent: 'center', gap: 8 },
  empty: { minHeight: 100, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12 },
  emptyTitle: { color: '#39465c', fontSize: 11, fontWeight: '700', marginTop: 7 },
});
