import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, StyleSheet, View } from 'react-native';
import DateTimePicker, { type DateTimePickerEvent } from '@react-native-community/datetimepicker';
import { LocalizedText as Text, LocalizedInput as TextInput } from './localization';
import { useQueryClient } from '@tanstack/react-query';
import * as Network from 'expo-network';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import { Download, Printer, RefreshCw, Search, Trash2 } from 'lucide-react-native';
import type { LoanTransactionSnapshot, SavedLocalCollection } from '@dairyflow/database/local-store';
import { renderDailyReceiptHtml, type DailyReceiptModel } from '@dairyflow/printing';
import type { DairySession } from '@dairyflow/shared';
import { displayReceiptNumber, displayTime12, formatInr, systemLocalDateTime } from '@dairyflow/utils';
import { sumMoney } from '@dairyflow/domain';
import { getMobileStore } from './mobile-store';
import { supabase } from './supabase';

const pageSize = 100;
type ShiftFilter = 'ALL' | 'MORNING' | 'EVENING';
type MilkFilter = 'ALL' | 'COW' | 'BUFFALO';

export function MobileRecords({ session }: { session: DairySession }) {
  const queryClient = useQueryClient();
  const [rows, setRows] = useState<readonly SavedLocalCollection[]>([]);
  const [selected, setSelected] = useState<SavedLocalCollection | null>(null);
  const [query, setQuery] = useState('');
  const [searchBy, setSearchBy] = useState<'customer' | 'date'>('customer');
  const [searchDate, setSearchDate] = useState(systemLocalDateTime().date);
  const [datePickerOpen, setDatePickerOpen] = useState(false);
  const [shift, setShift] = useState<ShiftFilter>('ALL');
  const [milk, setMilk] = useState<MilkFilter>('ALL');
  const [voidReason, setVoidReason] = useState('');
  const [offset, setOffset] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [working, setWorking] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const canVoid = session.role === 'OWNER' || session.role === 'MANAGER';

  const loadFirstPage = useCallback(() => {
    setLoading(true); setError('');
    try {
      const next = getMobileStore().listRecentCollections(pageSize, 0);
      setRows(next); setOffset(next.length); setHasMore(next.length === pageSize);
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Unable to read collection records on this phone.'); }
    finally { setLoading(false); }
  }, [session.dairyId, session.userId]);

  useEffect(() => { loadFirstPage(); }, [loadFirstPage]);

  const visible = useMemo(() => {
    const term = query.trim().toLowerCase();
    return rows.filter((row) => (searchBy === 'date' ? row.collectionDate === searchDate : (!term || row.customerCode.toLowerCase().includes(term)))
      && (shift === 'ALL' || row.shift === shift)
      && (milk === 'ALL' || row.milkType === milk));
  }, [milk, query, rows, searchBy, searchDate, shift]);

  const model: DailyReceiptModel | null = selected ? {
    dairyName: session.dairyName, dairyCode: session.dairyCode,
    date: selected.collectionDate.split('-').reverse().join('/'), time: displayTime12(selected.collectionTime),
    receiptNumber: displayReceiptNumber(selected.receiptNumber), customerCode: selected.customerCode, customerName: selected.customerName,
    shift: selected.shift === 'MORNING' ? 'Morning' : 'Evening', milkType: selected.milkType,
    quantityLiters: selected.quantityLiters, fat: selected.fat, snf: selected.snf, clr: selected.clr,
    rate: selected.rate, grossAmount: selected.grossAmount, reduction: sumMoney([selected.reduction, selected.loanRecovery]),
    loanRecovery: '0.00', bonus: selected.bonus, netAmount: selected.netAmount,
    footerMessage: session.dairyFooterMessage || 'Thank you',
  } : null;

  const loadMore = () => {
    if (loading || !hasMore || offset >= 500) return;
    setLoading(true); setError('');
    try {
      const next = getMobileStore().listRecentCollections(pageSize, offset);
      setRows((current) => [...current, ...next]); setOffset((current) => current + next.length); setHasMore(next.length === pageSize && offset + next.length < 500);
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Unable to load the next record page.'); }
    finally { setLoading(false); }
  };

  const printReceipt = async () => {
    if (!model || selected?.voidedAt) return;
    setWorking('print'); setError(''); setMessage('');
    try { await Print.printAsync({ html: renderDailyReceiptHtml(model) }); setMessage('Receipt opened in Android Print. Select a printer or save as PDF.'); }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'The receipt could not be printed.'); }
    finally { setWorking(''); }
  };

  const shareReceipt = async () => {
    if (!model || selected?.voidedAt) return;
    setWorking('share'); setError(''); setMessage('');
    try {
      if (!(await Sharing.isAvailableAsync())) throw new Error('PDF sharing is not available on this phone.');
      const { uri } = await Print.printToFileAsync({ html: renderDailyReceiptHtml(model) });
      await Sharing.shareAsync(uri, { mimeType: 'application/pdf', dialogTitle: `Receipt ${selected?.receiptNumber ?? ''}` });
      setMessage('Receipt PDF opened in the Android share sheet.');
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Receipt PDF could not be shared.'); }
    finally { setWorking(''); }
  };

  const voidCollection = async () => {
    if (!selected || !canVoid || selected.syncStatus !== 'SYNCED' || selected.voidedAt) return;
    const reason = voidReason.trim();
    if (reason.length < 3 || reason.length > 500) { setError('Enter a void reason between 3 and 500 characters.'); return; }
    const network = await Network.getNetworkStateAsync().catch(() => null);
    if (!network?.isConnected || network.isInternetReachable === false || !supabase) { setError('Connect to the dairy server before voiding a financial record.'); return; }
    Alert.alert('Void this collection?', 'The server will retain the record and audit the reason. A collection in a finalized settlement cannot be voided.', [
      { text: 'Keep record', style: 'cancel' },
      { text: 'Void collection', style: 'destructive', onPress: () => void completeVoid(selected, reason) },
    ]);
  };

  const completeVoid = async (record: SavedLocalCollection, reason: string) => {
    if (!supabase) return;
    setWorking('void'); setError(''); setMessage('');
    try {
      const { data, error: voidError } = await supabase.rpc('void_milk_collection', {
        p_dairy_id: session.dairyId, p_collection_id: record.id, p_reason: reason,
      });
      if (voidError) throw new Error(voidError.code === '42501'
        ? 'Only a dairy owner or manager can void collections.'
        : voidError.code === '22023' ? (voidError.message.includes('finalized') ? 'This collection belongs to a finalized settlement and cannot be voided.' : 'The server rejected the void. Check its status and reason.')
          : 'The server could not void this collection.');
      const response = data as { status?: unknown; voided_at?: unknown } | null;
      if (response?.status !== 'VOIDED' || typeof response.voided_at !== 'string') throw new Error('The server did not confirm the collection void.');
      const payload = data as { loan_reversals?: unknown; loan_status_updates?: unknown };
      const loanReversals = Array.isArray(payload.loan_reversals) ? payload.loan_reversals.map((row) => {
        const item = row as Record<string, unknown>;
        return {
          id: String(item.id), dairyId: String(item.dairy_id), loanId: String(item.loan_id),
          collectionId: typeof item.collection_id === 'string' ? item.collection_id : null,
          idempotencyKey: String(item.idempotency_key), kind: String(item.kind), amount: String(item.amount),
          note: typeof item.note === 'string' ? item.note : null, createdBy: String(item.created_by), createdAt: String(item.created_at),
        } satisfies LoanTransactionSnapshot;
      }) : [];
      const loanStatusUpdates = Array.isArray(payload.loan_status_updates) ? payload.loan_status_updates.map((row) => {
        const item = row as Record<string, unknown>;
        return { id: String(item.id), status: String(item.status), version: Number(item.version) };
      }) : [];
      const saved = getMobileStore().applyServerCollectionVoid(record.id, response.voided_at, reason, loanReversals, loanStatusUpdates);
      if (!saved) throw new Error('The server voided this collection, but this phone’s cached row could not be updated. Refresh Records before continuing.');
      setRows((current) => current.map((row) => row.id === record.id ? { ...row, voidedAt: response.voided_at as string } : row));
      setSelected((current) => current?.id === record.id ? { ...current, voidedAt: response.voided_at as string } : current);
      await queryClient.invalidateQueries({ queryKey: ['dashboard', session.dairyId] });
      setVoidReason(''); setMessage('Collection voided and audited on the server. Any affected draft statement was refreshed.');
    } catch (reasonError) { setError(reasonError instanceof Error ? reasonError.message : 'The collection could not be voided.'); }
    finally { setWorking(''); }
  };

  return <View style={styles.panel}>
    <View style={styles.heading}><View style={styles.headingCopy}><Text style={styles.title}>Collection records</Text><Text style={styles.subtitle}>Search saved collections by customer number or date.</Text></View><Pressable accessibilityLabel="Refresh collection records" disabled={loading || Boolean(working)} onPress={loadFirstPage} style={styles.refresh}><RefreshCw color="#425ff0" size={16} /></Pressable></View>
    <View style={styles.searchModeRow}><Pill label="Customer number" selected={searchBy === 'customer'} onPress={() => setSearchBy('customer')} /><Pill label="Date" selected={searchBy === 'date'} onPress={() => setSearchBy('date')} /></View>
    {searchBy === 'customer' ? <View style={styles.searchBox}><Search color="#8994a6" size={15} /><TextInput accessibilityLabel="Search customer number" value={query} onChangeText={setQuery} keyboardType="number-pad" placeholder="Customer number" placeholderTextColor="#aab3c1" style={styles.searchInput} /></View> : <><Pressable accessibilityRole="button" accessibilityLabel={`Select collection date ${searchDate}`} onPress={() => setDatePickerOpen(true)} style={styles.searchBox}><Text style={styles.dateValue}>{searchDate.split('-').reverse().join('/')}</Text></Pressable>{datePickerOpen ? <DateTimePicker value={new Date(`${searchDate}T12:00:00`)} mode="date" onChange={(event: DateTimePickerEvent, selectedDate?: Date) => { setDatePickerOpen(false); if (event.type === 'set' && selectedDate) setSearchDate(`${selectedDate.getFullYear()}-${String(selectedDate.getMonth() + 1).padStart(2, '0')}-${String(selectedDate.getDate()).padStart(2, '0')}`); }} /> : null}</>}
    <View style={styles.filterRow}><Text style={styles.filterLabel}>Shift</Text><Pill label="All" selected={shift === 'ALL'} onPress={() => setShift('ALL')} /><Pill label="Morning" selected={shift === 'MORNING'} onPress={() => setShift('MORNING')} /><Pill label="Evening" selected={shift === 'EVENING'} onPress={() => setShift('EVENING')} /></View>
    <View style={styles.filterRow}><Text style={styles.filterLabel}>Milk</Text><Pill label="All" selected={milk === 'ALL'} onPress={() => setMilk('ALL')} /><Pill label="Cow" selected={milk === 'COW'} onPress={() => setMilk('COW')} /><Pill label="Buffalo" selected={milk === 'BUFFALO'} onPress={() => setMilk('BUFFALO')} /></View>
    {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}{message ? <Text style={styles.success}>{message}</Text> : null}
    {loading && rows.length === 0 ? <View style={styles.loading}><ActivityIndicator color="#425ff0" /><Text style={styles.subtitle}>Loading local records…</Text></View> : visible.length ? <>
      <Text style={styles.count}>{rows.length} local records loaded · {visible.length} match the current filters</Text>
      {visible.map((row) => <Pressable key={row.id} accessibilityRole="button" accessibilityLabel={`View receipt ${row.receiptNumber}`} onPress={() => { setSelected(row); setVoidReason(''); setError(''); setMessage(''); }} style={[styles.record, row.voidedAt && styles.voidedRecord]}>
        <View style={styles.recordMain}><View style={styles.recordTop}><Text numberOfLines={1} style={styles.recordCustomer}>{row.customerCode} · {row.customerName}</Text></View><Text style={styles.detail}>{row.collectionDate} · {displayTime12(row.collectionTime)} · {row.shift} · {row.milkType} · {row.quantityLiters} L</Text><Text style={styles.receipt}>पावती {displayReceiptNumber(row.receiptNumber)}{row.voidedAt ? ' · रद्द' : ''}</Text></View><Text style={styles.amount}>{formatInr(row.netAmount)}</Text>
      </Pressable>)}
      {hasMore && offset < 500 ? <Pressable disabled={loading} onPress={loadMore} style={[styles.more, loading && styles.disabled]}><Text style={styles.moreText}>{loading ? 'Loading…' : 'Load more records'}</Text></Pressable> : null}
      {offset >= 500 && hasMore ? <Text style={styles.capNotice}>Showing the most recent 500 local records. Reconnect to sync older entries before searching them.</Text> : null}
    </> : <View style={styles.empty}><Search color="#8490a5" size={21} /><Text style={styles.emptyTitle}>{rows.length ? 'No matching records' : 'No collection records yet'}</Text><Text style={styles.subtitle}>{rows.length ? 'Clear a filter or change the date range.' : 'Collections saved on this phone will appear here.'}</Text></View>}
    {selected ? <View style={styles.detailCard}>
      <View style={styles.detailHeader}><View style={styles.headingCopy}><Text style={styles.sectionTitle}>Receipt details</Text><Text style={styles.subtitle}>{displayReceiptNumber(selected.receiptNumber)}</Text></View><Pressable accessibilityRole="button" onPress={() => setSelected(null)} style={styles.close}><Text style={styles.closeText}>Close</Text></Pressable></View>
      <Detail label="Customer" value={`${selected.customerCode} · ${selected.customerName}`} /><Detail label="Date / time" value={`${selected.collectionDate} · ${displayTime12(selected.collectionTime)}`} /><Detail label="Shift / milk" value={`${selected.shift} · ${selected.milkType}`} /><Detail label="Quantity · FAT / SNF / CLR" value={`${selected.quantityLiters} L · ${selected.fat} / ${selected.snf ?? '—'} / ${selected.clr ?? '—'}`} /><Detail label="Rate · gross" value={`${selected.rate} · ${formatInr(selected.grossAmount)}`} /><Detail label="Reduction · loan recovery · bonus" value={`${formatInr(sumMoney([selected.reduction, selected.loanRecovery]))} · ${formatInr(selected.bonus)}`} /><Detail label="Net payable" value={formatInr(selected.netAmount)} />
      <View style={styles.actions}><Pressable accessibilityRole="button" disabled={Boolean(selected.voidedAt) || Boolean(working)} onPress={() => void printReceipt()} style={[styles.action, (Boolean(selected.voidedAt) || Boolean(working)) && styles.disabled]}><Printer color="#425ff0" size={14} /><Text style={styles.actionText}>{working === 'print' ? 'Preparing…' : 'Print receipt'}</Text></Pressable><Pressable accessibilityRole="button" disabled={Boolean(selected.voidedAt) || Boolean(working)} onPress={() => void shareReceipt()} style={[styles.action, (Boolean(selected.voidedAt) || Boolean(working)) && styles.disabled]}><Download color="#425ff0" size={14} /><Text style={styles.actionText}>{working === 'share' ? 'Preparing…' : 'Share / save PDF'}</Text></Pressable></View>
      {canVoid && !selected.voidedAt ? selected.syncStatus === 'SYNCED' ? <>
        <Text style={styles.label}>Void reason · required</Text><TextInput accessibilityLabel="Collection void reason" value={voidReason} onChangeText={setVoidReason} maxLength={500} multiline placeholder="Explain why this collection is being voided" placeholderTextColor="#aab3c1" style={styles.reasonInput} />
        <Pressable accessibilityRole="button" disabled={working !== '' || voidReason.trim().length < 3} onPress={() => void voidCollection()} style={[styles.voidButton, (working !== '' || voidReason.trim().length < 3) && styles.disabled]}><Trash2 color="#a95048" size={14} /><Text style={styles.voidText}>{working === 'void' ? 'Voiding…' : 'Void collection with reason'}</Text></Pressable>
      </> : <Text style={styles.capNotice}>Only server-synced records can be voided. This collection remains in its local sync queue.</Text> : null}
      <Text style={styles.receiptFootnote}>A collection’s recorded financial values are immutable. To correct one, void it with a reason and create a replacement collection.</Text>
    </View> : null}
  </View>;
}

function Pill({ label, selected, onPress }: { label: string; selected: boolean; onPress: () => void }) {
  return <Pressable accessibilityRole="radio" accessibilityState={{ selected }} onPress={onPress} style={[styles.pill, selected && styles.pillActive]}><Text style={[styles.pillText, selected && styles.pillTextActive]}>{label}</Text></Pressable>;
}
function Detail({ label, value }: { label: string; value: string }) {
  return <View style={styles.detailLine}><Text style={styles.detailLabel}>{label}</Text><Text style={styles.detailValue}>{value}</Text></View>;
}

const styles = StyleSheet.create({
  panel: { padding: 15, borderRadius: 13, borderWidth: 1, borderColor: '#e8ecf2', backgroundColor: '#fff' }, heading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }, headingCopy: { flex: 1 }, title: { color: '#202d45', fontSize: 16, fontWeight: '800' }, subtitle: { color: '#8793a6', fontSize: 9, lineHeight: 14, marginTop: 4 }, refresh: { minWidth: 40, minHeight: 40, alignItems: 'center', justifyContent: 'center', borderRadius: 9, backgroundColor: '#eef2ff' },
  searchModeRow: { flexDirection: 'row', gap: 7, marginTop: 12 }, dateValue: { color: '#26344c', fontSize: 11, fontWeight: '700' },
  searchBox: { minHeight: 42, flexDirection: 'row', alignItems: 'center', gap: 7, paddingHorizontal: 9, marginTop: 12, borderRadius: 8, borderWidth: 1, borderColor: '#dfe4ec' }, searchInput: { flex: 1, color: '#26344c', fontSize: 10 }, label: { color: '#56647b', fontSize: 8, fontWeight: '700', marginTop: 8 }, filterRow: { flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 8 }, filterLabel: { width: 34, color: '#56647b', fontSize: 8, fontWeight: '800' }, pill: { minHeight: 30, paddingHorizontal: 8, justifyContent: 'center', borderRadius: 7, backgroundColor: '#f2f4f8' }, pillActive: { backgroundColor: '#e9eeff' }, pillText: { color: '#708098', fontSize: 8, fontWeight: '700' }, pillTextActive: { color: '#3b58e7' }, error: { color: '#ad4b4b', fontSize: 9, lineHeight: 14, marginTop: 9 }, success: { color: '#287d55', backgroundColor: '#f0f8f2', fontSize: 9, lineHeight: 14, padding: 9, borderRadius: 8, marginTop: 9 }, count: { color: '#8994a6', fontSize: 8, marginTop: 11, marginBottom: 3 }, loading: { minHeight: 105, alignItems: 'center', justifyContent: 'center', gap: 8 }, record: { minHeight: 64, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: '#edf0f5' }, voidedRecord: { opacity: .76 }, recordMain: { flex: 1 }, recordTop: { flexDirection: 'row', alignItems: 'center', gap: 5 }, recordCustomer: { flex: 1, color: '#354158', fontSize: 9, fontWeight: '700' }, detail: { color: '#8290a4', fontSize: 8, marginTop: 4 }, receipt: { color: '#9aa3b1', fontSize: 7, marginTop: 3 }, amount: { color: '#26344c', fontSize: 9, fontWeight: '800' }, more: { minHeight: 40, alignItems: 'center', justifyContent: 'center', marginTop: 9, borderRadius: 8, backgroundColor: '#eef2ff' }, moreText: { color: '#405dec', fontSize: 9, fontWeight: '700' }, disabled: { opacity: .5 }, capNotice: { color: '#8c7858', backgroundColor: '#fff8eb', borderRadius: 7, padding: 8, marginTop: 9, fontSize: 8, lineHeight: 13 }, empty: { minHeight: 120, alignItems: 'center', justifyContent: 'center', gap: 7 }, emptyTitle: { color: '#39465c', fontSize: 10, fontWeight: '700' },
  detailCard: { padding: 10, marginTop: 12, borderWidth: 1, borderColor: '#e7ebf2', borderRadius: 9, backgroundColor: '#fafbfe' }, detailHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }, sectionTitle: { color: '#354158', fontSize: 10, fontWeight: '800' }, close: { minHeight: 32, justifyContent: 'center', paddingHorizontal: 9, borderRadius: 7, backgroundColor: '#eef1f6' }, closeText: { color: '#64728a', fontSize: 8, fontWeight: '700' }, detailLine: { minHeight: 32, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 5, borderBottomWidth: 1, borderBottomColor: '#edf0f5' }, detailLabel: { flex: 1, color: '#7f8ba0', fontSize: 8 }, detailValue: { flex: 1, textAlign: 'right', color: '#354158', fontSize: 8, fontWeight: '700' }, actions: { flexDirection: 'row', gap: 6, marginTop: 9 }, action: { minHeight: 39, flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5, borderRadius: 8, backgroundColor: '#eef2ff' }, actionText: { color: '#405dec', fontSize: 8, fontWeight: '700' }, reasonInput: { minHeight: 57, textAlignVertical: 'top', borderRadius: 8, borderWidth: 1, borderColor: '#ead8d6', padding: 8, color: '#26344c', fontSize: 9, marginTop: 5 }, voidButton: { minHeight: 39, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5, marginTop: 8, borderRadius: 8, backgroundColor: '#fff0ee' }, voidText: { color: '#a95048', fontSize: 9, fontWeight: '700' }, receiptFootnote: { color: '#8d97a6', fontSize: 7, lineHeight: 12, marginTop: 9 },
});
