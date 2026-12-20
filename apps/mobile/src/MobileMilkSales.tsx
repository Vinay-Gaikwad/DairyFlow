import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import { LocalizedInput as TextInput, LocalizedText as Text } from './localization';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import { Check, Printer, Share2 } from 'lucide-react-native';
import type { DairySession } from '@dairyflow/shared';
import type { LocalDashboardMetrics, SavedLocalSale } from '@dairyflow/database/local-store';
import { sumMoney } from '@dairyflow/domain';
import { formatInr } from '@dairyflow/utils';
import { renderMilkSaleReceiptHtml } from '@dairyflow/printing';
import { getMobileStore } from './mobile-store';

type MilkType = 'COW' | 'BUFFALO';

function displayDate(iso: string) {
  return iso.split('-').reverse().join('/');
}

function receiptSequence(receiptNumber: string) {
  return receiptNumber.match(/-(\d{4,})$/)?.[1] ?? receiptNumber;
}

export function MobileMilkSales({ session }: { session: DairySession }) {
  const [milkType, setMilkType] = useState<MilkType>('COW');
  const [quantity, setQuantity] = useState('');
  const [rate, setRate] = useState('');
  const [note, setNote] = useState('');
  const [summary, setSummary] = useState<LocalDashboardMetrics | null>(null);
  const [sales, setSales] = useState<readonly SavedLocalSale[]>([]);
  const [receipt, setReceipt] = useState<SavedLocalSale | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const now = new Date();
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: session.dairyTimezone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(now);
  const totalSales = useMemo(() => sumMoney(sales.filter((sale) => !sale.voidedAt).map((sale) => sale.totalAmount)), [sales]);
  const totalSoldLiters = useMemo(() => sales.filter((sale) => !sale.voidedAt)
    .reduce((total, sale) => total + Number(sale.quantityLiters), 0).toFixed(3), [sales]);

  const refresh = useCallback(() => {
    try {
      const store = getMobileStore();
      setSummary(store.getDashboardMetrics(today));
      setSales(store.listMilkSales(today, 200));
    } catch {
      setSummary(null);
      setSales([]);
    }
  }, [today]);
  useEffect(() => { refresh(); }, [refresh]);

  const model = (saved: SavedLocalSale) => {
    const stamp = new Date(saved.soldAt);
    const date = new Intl.DateTimeFormat('en-GB', {
      timeZone: session.dairyTimezone, day: '2-digit', month: '2-digit', year: 'numeric',
    }).format(stamp);
    const time = new Intl.DateTimeFormat('en-IN', {
      timeZone: session.dairyTimezone, hour: '2-digit', minute: '2-digit', hour12: true,
    }).format(stamp);
    return {
      dairyName: session.dairyName, dairyCode: session.dairyCode,
      receiptNumber: receiptSequence(saved.receiptNumber), date, time,
      milkType: saved.milkType, quantityLiters: saved.quantityLiters,
      rate: saved.rate, totalAmount: saved.totalAmount, note: saved.note,
    } as const;
  };
  const print = async (saved: SavedLocalSale) => {
    setBusy(true); setError(''); setMessage('');
    try {
      await Print.printAsync({ html: renderMilkSaleReceiptHtml(model(saved)) });
      setMessage('The Marathi 79 × 150 mm sale bill is ready to print.');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'The sale bill could not be opened.');
    } finally { setBusy(false); }
  };
  const sharePdf = async (saved: SavedLocalSale) => {
    setBusy(true); setError(''); setMessage('');
    try {
      if (!(await Sharing.isAvailableAsync())) throw new Error('PDF sharing is not available on this phone.');
      const { uri } = await Print.printToFileAsync({ html: renderMilkSaleReceiptHtml(model(saved)) });
      await Sharing.shareAsync(uri, { mimeType: 'application/pdf', dialogTitle: 'दूध विक्री पावती' });
      setMessage('The Marathi sale bill PDF is ready to save or share.');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'The sale PDF could not be created.');
    } finally { setBusy(false); }
  };
  const save = () => {
    setError(''); setMessage('');
    try {
      if (!quantity.trim() || !rate.trim()) throw new Error('Enter the quantity and rate.');
      setBusy(true);
      const saved = getMobileStore().saveMilkSale({
        milkType, quantityLiters: quantity.trim(), rate: rate.trim(),
        soldAt: new Date().toISOString(), note: note.trim() || null,
      });
      setReceipt(saved);
      setQuantity(''); setRate(''); setNote('');
      refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'The milk sale could not be saved.');
    } finally { setBusy(false); }
  };

  const currentTime = new Intl.DateTimeFormat('en-IN', {
    timeZone: session.dairyTimezone, hour: '2-digit', minute: '2-digit', hour12: true,
  }).format(now);

  return <View style={styles.panel}>
    <View style={styles.heading}><View style={{ flex: 1 }}><Text style={styles.title}>Sell milk</Text><Text style={styles.subtitle}>Record walk-in sales separately from farmer collections.</Text></View><Text style={styles.live}>LIVE</Text></View>
    <View style={styles.summaryGrid}>
      <Summary label="Collected today" value={(summary?.totalLiters ?? '0.000') + ' L'} />
      <Summary label="Sold today" value={totalSoldLiters + ' L'} />
      <Summary label="Sales amount" value={formatInr(totalSales)} />
      <Summary label="Sale receipts" value={String(sales.filter((sale) => !sale.voidedAt).length)} />
    </View>
    <Text style={styles.label}>Milk type</Text>
    <View style={styles.typeRow}>{(['COW', 'BUFFALO'] as const).map((type) => <Pressable key={type} accessibilityRole="radio" accessibilityState={{ selected: milkType === type }} onPress={() => setMilkType(type)} style={[styles.type, milkType === type && styles.typeActive]}><Text style={[styles.typeText, milkType === type && styles.typeTextActive]}>{type === 'COW' ? 'Cow' : 'Buffalo'}</Text></Pressable>)}</View>
    <View style={styles.fields}>
      <Field label="Quantity (L)" value={quantity} onChangeText={setQuantity} keyboardType="decimal-pad" />
      <Field label="Rate (₹ / L)" value={rate} onChangeText={setRate} keyboardType="decimal-pad" />
    </View>
    <Field label="Note · optional" value={note} onChangeText={setNote} />
    <Text style={styles.timestamp}>Sale date and time: {displayDate(today)} · {currentTime}</Text>
    {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
    {message ? <Text accessibilityLiveRegion="polite" style={styles.success}>{message}</Text> : null}
    <Pressable accessibilityRole="button" disabled={busy} onPress={save} style={[styles.primary, busy && styles.disabled]}>{busy ? <ActivityIndicator color="#fff" /> : <Check color="#fff" size={16} />}<Text style={styles.primaryText}>{busy ? 'Saving…' : 'Save sale and make bill'}</Text></Pressable>
    {receipt ? <View style={styles.receiptCard}>
      <Text style={styles.receiptTitle}>Sale saved · Bill #{receiptSequence(receipt.receiptNumber)}</Text>
      <Text style={styles.receiptInfo}>{receipt.quantityLiters} L × {formatInr(receipt.rate)} = {formatInr(receipt.totalAmount)}</Text>
      <View style={styles.actions}><Pressable disabled={busy} onPress={() => void print(receipt)} style={styles.action}><Printer color="#405dec" size={14} /><Text style={styles.actionText}>Print 79 × 150 mm</Text></Pressable><Pressable disabled={busy} onPress={() => void sharePdf(receipt)} style={styles.action}><Share2 color="#405dec" size={14} /><Text style={styles.actionText}>Save PDF</Text></Pressable></View>
    </View> : null}
    <View style={styles.recentHeading}><Text style={styles.recentTitle}>Recent sales · {displayDate(today)}</Text><Pressable onPress={refresh}><Text style={styles.refresh}>Refresh</Text></Pressable></View>
    {sales.length ? sales.slice(0, 12).map((sale) => <View key={sale.id} style={styles.saleRow}>
      <View style={{ flex: 1 }}><Text style={styles.saleName}>#{receiptSequence(sale.receiptNumber)} · {sale.milkType === 'COW' ? 'Cow' : 'Buffalo'} · {sale.quantityLiters} L</Text><Text style={styles.saleMeta}>{new Intl.DateTimeFormat('en-IN', { timeZone: session.dairyTimezone, hour: '2-digit', minute: '2-digit', hour12: true }).format(new Date(sale.soldAt))} · ₹{sale.rate}/L</Text></View>
      <Text style={styles.saleAmount}>{formatInr(sale.totalAmount)}</Text>
    </View>) : <Text style={styles.empty}>No milk sales recorded today.</Text>}
    <Text style={styles.note}>Sales are saved on this phone first. They sync when this device is online.</Text>
  </View>;
}

function Field({ label, value, onChangeText, keyboardType = 'default' }: { label: string; value: string; onChangeText: (value: string) => void; keyboardType?: 'default' | 'decimal-pad' }) {
  return <View style={styles.field}><Text style={styles.label}>{label}</Text><TextInput accessibilityLabel={label} value={value} onChangeText={onChangeText} keyboardType={keyboardType} maxLength={keyboardType === 'default' ? 120 : 12} placeholder="0.00" placeholderTextColor="#9ca8ba" style={styles.input} /></View>;
}
function Summary({ label, value }: { label: string; value: string }) {
  return <View style={styles.summary}><Text style={styles.summaryLabel}>{label}</Text><Text numberOfLines={1} style={styles.summaryValue}>{value}</Text></View>;
}

const styles = StyleSheet.create({
  panel: { padding: 14, marginTop: 14, borderRadius: 13, borderWidth: 1, borderColor: '#e8ecf2', backgroundColor: '#fff' },
  heading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  title: { color: '#202d45', fontSize: 16, fontWeight: '800' },
  subtitle: { color: '#8793a6', fontSize: 10, lineHeight: 15, marginTop: 4 },
  live: { color: '#258859', backgroundColor: '#eaf7ef', borderRadius: 6, paddingHorizontal: 8, paddingVertical: 5, fontSize: 8, fontWeight: '800' },
  summaryGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 7, marginTop: 12 },
  summary: { width: '48%', minHeight: 61, padding: 9, borderRadius: 8, backgroundColor: '#f7f8fc', borderWidth: 1, borderColor: '#edf0f5' },
  summaryLabel: { color: '#8390a5', fontSize: 8, fontWeight: '600' },
  summaryValue: { color: '#26344c', fontSize: 13, fontWeight: '800', marginTop: 7 },
  label: { color: '#526078', fontSize: 10, fontWeight: '700', marginTop: 10, marginBottom: 5 },
  typeRow: { flexDirection: 'row', gap: 7 },
  type: { minHeight: 38, flex: 1, alignItems: 'center', justifyContent: 'center', borderRadius: 8, borderWidth: 1, borderColor: '#e1e6ef' },
  typeActive: { backgroundColor: '#eef2ff', borderColor: '#abb9ff' },
  typeText: { color: '#6f7d93', fontSize: 10, fontWeight: '700' },
  typeTextActive: { color: '#405dec' },
  fields: { flexDirection: 'row', gap: 8 },
  field: { flex: 1 },
  input: { minHeight: 43, borderRadius: 8, borderWidth: 1, borderColor: '#dfe4ec', paddingHorizontal: 10, color: '#26344c', fontSize: 12, backgroundColor: '#fff' },
  timestamp: { color: '#8a96a9', fontSize: 8, marginTop: 8 },
  primary: { minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7, borderRadius: 9, backgroundColor: '#365cf5', marginTop: 12 },
  primaryText: { color: '#fff', fontSize: 10, fontWeight: '800' },
  disabled: { opacity: 0.55 },
  error: { color: '#ad4b4b', fontSize: 10, lineHeight: 15, marginTop: 8 },
  success: { color: '#278958', fontSize: 9, lineHeight: 14, marginTop: 8 },
  receiptCard: { padding: 10, marginTop: 10, borderRadius: 9, backgroundColor: '#f0f8f3' },
  receiptTitle: { color: '#267e54', fontSize: 10, fontWeight: '800' },
  receiptInfo: { color: '#50627c', fontSize: 9, marginTop: 4 },
  actions: { flexDirection: 'row', gap: 7, marginTop: 8 },
  action: { minHeight: 37, flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5, borderRadius: 7, backgroundColor: '#fff' },
  actionText: { color: '#405dec', fontSize: 9, fontWeight: '700' },
  recentHeading: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 16, marginBottom: 5 },
  recentTitle: { color: '#354158', fontSize: 10, fontWeight: '800' },
  refresh: { color: '#405dec', fontSize: 9, fontWeight: '700' },
  saleRow: { minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, borderTopWidth: 1, borderTopColor: '#edf0f5' },
  saleName: { color: '#46546a', fontSize: 9, fontWeight: '700' },
  saleMeta: { color: '#8b97a9', fontSize: 8, marginTop: 3 },
  saleAmount: { color: '#26344c', fontSize: 10, fontWeight: '800' },
  empty: { color: '#929eaf', fontSize: 9, marginTop: 8 },
  note: { color: '#929eaf', fontSize: 8, lineHeight: 12, marginTop: 12 },
});
