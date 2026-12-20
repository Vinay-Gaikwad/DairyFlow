import { useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import { LocalizedText as Text, LocalizedInput as TextInput } from './localization';
import { useQuery } from '@tanstack/react-query';
import { ChartNoAxesCombined, Droplets, RefreshCw, Users } from 'lucide-react-native';
import { sumMoney } from '@dairyflow/domain';
import type { LocalDashboardDay } from '@dairyflow/database/local-store';
import type { DairySession } from '@dairyflow/shared';
import { billingPeriodForDate, dairyLocalDate, formatInr } from '@dairyflow/utils';
import { getMobileStore } from './mobile-store';

type Preset = 'TODAY' | 'YESTERDAY' | '7' | '10' | '30' | 'CUSTOM';

function addDays(value: string, amount: number): string {
  const [year, month, day] = value.split('-').map(Number);
  return new Date(Date.UTC(year!, month! - 1, day! + amount)).toISOString().slice(0, 10);
}

function selectedRange(preset: Preset, today: string, customFrom: string, customTo: string) {
  if (preset === 'CUSTOM') return { startsOn: customFrom, endsOn: customTo };
  if (preset === 'TODAY') return { startsOn: today, endsOn: today };
  if (preset === 'YESTERDAY') {
    const yesterday = addDays(today, -1);
    return { startsOn: yesterday, endsOn: yesterday };
  }
  return { startsOn: addDays(today, -(Number(preset) - 1)), endsOn: today };
}

export function MobileDashboard({ session }: { session: DairySession }) {
  const today = dairyLocalDate(new Date(), session.dairyTimezone);
  const [preset, setPreset] = useState<Preset>('TODAY');
  const [customFrom, setCustomFrom] = useState(today);
  const [customTo, setCustomTo] = useState(today);
  const range = useMemo(() => selectedRange(preset, today, customFrom, customTo), [customFrom, customTo, preset, today]);
  const rangeLengthDays = (Date.parse(`${range.endsOn}T00:00:00.000Z`) - Date.parse(`${range.startsOn}T00:00:00.000Z`)) / 86_400_000;
  const validRange = /^\d{4}-\d{2}-\d{2}$/.test(range.startsOn) && /^\d{4}-\d{2}-\d{2}$/.test(range.endsOn) && range.startsOn <= range.endsOn && rangeLengthDays <= 365;
  const query = useQuery({
    queryKey: ['dashboard', session.dairyId, range.startsOn, range.endsOn, session.billingMode, session.dairyTimezone],
    enabled: validRange,
    queryFn: () => {
      const store = getMobileStore();
      const metrics = store.getDashboardMetrics(range.startsOn, range.endsOn);
      const trend = store.getDashboardTrend(range.startsOn, range.endsOn);
      const period = session.billingMode === 'CUSTOM' ? { startsOn: today, endsOn: today } : billingPeriodForDate(today);
      const periodMetrics = store.getDashboardMetrics(period.startsOn, period.endsOn);
      const loans = store.listLoans(2000);
      return { metrics, trend, periodPayable: periodMetrics.totalPayable, outstandingLoans: sumMoney(loans.map((loan) => loan.outstanding)) };
    },
  });
  const data = query.data;
  const maxLiters = data?.trend.reduce((max, row) => Math.max(max, Number(row.totalLiters)), 0) ?? 0;
  const maxPayable = data?.trend.reduce((max, row) => Math.max(max, Number(row.totalPayable)), 0) ?? 0;
  const title = preset === 'TODAY' ? 'Today' : preset === 'YESTERDAY' ? 'Yesterday' : preset === 'CUSTOM' ? `${range.startsOn} — ${range.endsOn}` : `Last ${preset} days`;

  return <View style={styles.panel}>
    <View style={styles.heading}><View style={styles.headingCopy}><Text style={styles.title}>Dairy overview</Text><Text style={styles.subtitle}>Financial totals use the values saved on this phone.</Text></View><Pressable accessibilityLabel="Refresh dashboard" onPress={() => void query.refetch()} style={styles.refresh}><RefreshCw color="#425ff0" size={17} /></Pressable></View>
    <View style={styles.filterRow}>{(['TODAY', 'YESTERDAY', '7', '10', '30', 'CUSTOM'] as const).map((item) => <Pressable key={item} accessibilityRole="button" accessibilityState={{ selected: preset === item }} onPress={() => setPreset(item)} style={[styles.filter, preset === item && styles.filterActive]}><Text style={[styles.filterText, preset === item && styles.filterTextActive]}>{item === 'TODAY' ? 'Today' : item === 'YESTERDAY' ? 'Yesterday' : item === 'CUSTOM' ? 'Custom' : `${item}d`}</Text></Pressable>)}</View>
    {preset === 'CUSTOM' ? <View style={styles.dateRow}><View style={styles.dateField}><Text style={styles.label}>From · YYYY-MM-DD</Text><TextInput accessibilityLabel="Report start date" autoCapitalize="none" value={customFrom} onChangeText={setCustomFrom} style={styles.input} placeholder="YYYY-MM-DD" /></View><View style={styles.dateField}><Text style={styles.label}>To · YYYY-MM-DD</Text><TextInput accessibilityLabel="Report end date" autoCapitalize="none" value={customTo} onChangeText={setCustomTo} style={styles.input} placeholder="YYYY-MM-DD" /></View></View> : null}
    {!validRange ? <Text style={styles.error}>Enter a valid date range no longer than 366 days.</Text> : query.isLoading ? <View style={styles.loading}><ActivityIndicator color="#425ff0" /><Text style={styles.subtitle}>Reading local dashboard…</Text></View> : query.isError ? <Text style={styles.error}>Unable to read this phone’s dashboard cache. Refresh to try again.</Text> : data ? <>
      <Text style={styles.rangeTitle}>{title}</Text>
      <View style={styles.metricGrid}>
        <Metric label="Milk collected" value={`${data.metrics.totalLiters} L`} detail={`${data.metrics.collectionCount} entries`} icon={<Droplets color="#4c68ee" size={17} />} />
        <Metric label="Net payable" value={formatInr(data.metrics.totalPayable)} detail={`Gross ${formatInr(data.metrics.grossAmount)}`} icon={<ChartNoAxesCombined color="#2fa36b" size={17} />} />
        <Metric label="Customers" value={String(data.metrics.activeCustomers)} detail={`${data.metrics.totalCustomers} total in cache`} icon={<Users color="#845cd8" size={17} />} />
        <Metric label={session.billingMode === 'CUSTOM' ? 'Today payable' : 'Current 10-day payable'} value={formatInr(data.periodPayable)} detail={session.billingMode === 'CUSTOM' ? 'Custom billing range selected on the bills screen' : 'Saved collections in this period'} />
        <Metric label="Outstanding loans" value={formatInr(data.outstandingLoans)} detail="Cached loan ledger balances" />
        <Metric label="Loan recovery" value={formatInr(data.metrics.loanRecovery)} detail="Total from saved collections" />
      </View>
      <View style={styles.splitSummary}>
        <Breakdown label="Morning / Evening" first="Morning" firstValue={data.metrics.morningLiters} second="Evening" secondValue={data.metrics.eveningLiters} />
        <Breakdown label="Cow / Buffalo" first="Cow" firstValue={data.metrics.cowLiters} second="Buffalo" secondValue={data.metrics.buffaloLiters} />
      </View>
      <View style={styles.chartCard}><Text style={styles.chartTitle}>Daily litres</Text><Text style={styles.chartHint}>Trend for {range.startsOn} through {range.endsOn}</Text>{data.trend.length ? data.trend.map((row) => <DailyBar key={row.collectionDate} row={row} max={maxLiters} />) : <Text style={styles.empty}>No local collections in this period.</Text>}</View>
      <View style={styles.chartCard}><Text style={styles.chartTitle}>Daily payable</Text>{data.trend.length ? data.trend.map((row) => <DailyAmountBar key={row.collectionDate} row={row} max={maxPayable} />) : <Text style={styles.empty}>No local collections in this period.</Text>}</View>
      <View style={styles.chartCard}><Text style={styles.chartTitle}>FAT / SNF trend</Text>{data.trend.length ? data.trend.map((row) => <View key={row.collectionDate} style={styles.fatRow}><Text style={styles.fatDate}>{row.collectionDate}</Text><Text style={styles.fatValue}>FAT {row.averageFat ?? '—'}</Text><Text style={styles.fatValue}>SNF {row.averageSnf ?? '—'}</Text><Text style={styles.fatCount}>{row.collectionCount}</Text></View>) : <Text style={styles.empty}>No milk quality readings in this period.</Text>}</View>
    </> : null}
    <Text style={styles.cacheNote}>Dashboard values reflect data saved on this phone. Pending entries will upload automatically when you reconnect.</Text>
  </View>;
}

function Metric({ label, value, detail, icon }: { label: string; value: string; detail: string; icon?: React.ReactNode }) {
  return <View style={styles.metric}><View style={styles.metricTop}><Text style={styles.metricLabel}>{label}</Text>{icon}</View><Text numberOfLines={1} style={styles.metricValue}>{value}</Text><Text numberOfLines={1} style={styles.metricDetail}>{detail}</Text></View>;
}

function Breakdown({ label, first, firstValue, second, secondValue }: { label: string; first: string; firstValue: string; second: string; secondValue: string }) {
  const total = Number(firstValue) + Number(secondValue);
  const firstWidth = total > 0 ? Number(firstValue) / total * 100 : 0;
  const secondWidth = total > 0 ? Number(secondValue) / total * 100 : 0;
  return <View style={styles.breakdown}><Text style={styles.breakdownTitle}>{label}</Text><Text style={styles.breakdownValue}>{first} · {firstValue} L</Text><View style={styles.breakdownTrack}><View style={[styles.breakdownFill, { width: `${firstWidth}%` }]} /></View><Text style={styles.breakdownValue}>{second} · {secondValue} L</Text><View style={styles.breakdownTrack}><View style={[styles.breakdownFillAlt, { width: `${secondWidth}%` }]} /></View></View>;
}

function DailyBar({ row, max }: { row: LocalDashboardDay; max: number }) {
  const proportion = max > 0 ? Math.min(100, Number(row.totalLiters) / max * 100) : 0;
  return <View style={styles.barRow}><Text style={styles.barDate}>{row.collectionDate.slice(5)}</Text><View style={styles.barTrack}><View style={[styles.barFill, { width: `${proportion}%` }]} /></View><Text style={styles.barValue}>{row.totalLiters} L</Text></View>;
}

function DailyAmountBar({ row, max }: { row: LocalDashboardDay; max: number }) {
  const proportion = max > 0 ? Math.min(100, Number(row.totalPayable) / max * 100) : 0;
  return <View style={styles.barRow}><Text style={styles.barDate}>{row.collectionDate.slice(5)}</Text><View style={styles.barTrack}><View style={[styles.amountBarFill, { width: `${proportion}%` }]} /></View><Text style={styles.amountValue}>{formatInr(row.totalPayable)}</Text></View>;
}

const styles = StyleSheet.create({
  panel: { padding: 15, borderRadius: 13, borderWidth: 1, borderColor: '#e8ecf2', backgroundColor: '#fff' },
  heading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 9 },
  headingCopy: { flex: 1 }, title: { color: '#202d45', fontSize: 16, fontWeight: '800' },
  subtitle: { color: '#8793a6', fontSize: 10, lineHeight: 15, marginTop: 5 },
  refresh: { minWidth: 40, minHeight: 40, alignItems: 'center', justifyContent: 'center', borderRadius: 9, backgroundColor: '#eef2ff' },
  filterRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 13 }, filter: { minHeight: 35, paddingHorizontal: 10, justifyContent: 'center', borderRadius: 8, backgroundColor: '#f2f4f8' }, filterActive: { backgroundColor: '#e9eeff' }, filterText: { color: '#708098', fontSize: 10, fontWeight: '700' }, filterTextActive: { color: '#3b58e7' },
  dateRow: { flexDirection: 'row', gap: 8, marginTop: 7 }, dateField: { flex: 1 }, label: { color: '#56647b', fontSize: 9, fontWeight: '700', marginTop: 8 }, input: { height: 40, borderRadius: 8, borderWidth: 1, borderColor: '#dfe4ec', paddingHorizontal: 9, marginTop: 5, color: '#1b263d', fontSize: 11 },
  rangeTitle: { color: '#42516a', fontSize: 11, fontWeight: '700', marginTop: 15 }, loading: { minHeight: 115, alignItems: 'center', justifyContent: 'center', gap: 9 }, error: { color: '#ad4b4b', fontSize: 11, lineHeight: 16, marginTop: 12 },
  metricGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 9 }, metric: { width: '48%', minHeight: 93, padding: 10, borderRadius: 10, backgroundColor: '#f8f9fc', borderWidth: 1, borderColor: '#eef0f5' }, metricTop: { flexDirection: 'row', justifyContent: 'space-between', gap: 3 }, metricLabel: { flex: 1, color: '#758198', fontSize: 9, fontWeight: '600' }, metricValue: { color: '#1c2941', fontSize: 17, fontWeight: '800', marginTop: 11 }, metricDetail: { color: '#98a2b2', fontSize: 8, marginTop: 4 },
  splitSummary: { flexDirection: 'row', gap: 8, marginTop: 8 }, breakdown: { flex: 1, minHeight: 82, justifyContent: 'center', padding: 10, borderRadius: 9, backgroundColor: '#f4f6fb' }, breakdownTitle: { color: '#39465c', fontSize: 9, fontWeight: '800', marginBottom: 4 }, breakdownValue: { color: '#748198', fontSize: 9, lineHeight: 16 }, breakdownTrack: { height: 5, borderRadius: 5, backgroundColor: '#e5e9f2', overflow: 'hidden', marginBottom: 3 }, breakdownFill: { height: 5, borderRadius: 5, backgroundColor: '#526df4' }, breakdownFillAlt: { height: 5, borderRadius: 5, backgroundColor: '#2fa36b' },
  chartCard: { padding: 11, marginTop: 10, borderRadius: 9, borderWidth: 1, borderColor: '#edf0f5' }, chartTitle: { color: '#354158', fontSize: 11, fontWeight: '800' }, chartHint: { color: '#99a2b0', fontSize: 8, marginTop: 3 }, barRow: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 25 }, barDate: { width: 34, color: '#7a879b', fontSize: 8 }, barTrack: { flex: 1, height: 7, borderRadius: 6, backgroundColor: '#edf0f8', overflow: 'hidden' }, barFill: { height: 7, borderRadius: 6, backgroundColor: '#526df4' }, amountBarFill: { height: 7, borderRadius: 6, backgroundColor: '#2fa36b' }, barValue: { width: 48, textAlign: 'right', color: '#46536a', fontSize: 8, fontWeight: '700' }, amountValue: { width: 58, textAlign: 'right', color: '#46536a', fontSize: 7, fontWeight: '700' },
  fatRow: { minHeight: 27, flexDirection: 'row', alignItems: 'center', borderBottomWidth: 1, borderBottomColor: '#f0f2f6', gap: 4 }, fatDate: { flex: 1.2, color: '#7a879b', fontSize: 8 }, fatValue: { flex: 1, color: '#46536a', fontSize: 8, fontWeight: '600' }, fatCount: { width: 15, textAlign: 'right', color: '#9ba4b1', fontSize: 8 }, empty: { color: '#8793a6', fontSize: 10, marginTop: 10 }, cacheNote: { color: '#8994a6', fontSize: 8, lineHeight: 13, marginTop: 12 },
});
