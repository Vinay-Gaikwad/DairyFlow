import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import * as Network from 'expo-network';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import { File, Paths } from 'expo-file-system';
import { Download, Printer, RefreshCw } from 'lucide-react-native';
import { aggregateCollectionReport, aggregateLoanReconciliation, aggregatePaymentReconciliation, sumDecimals, sumMoney, type CollectionReportGroup, type CollectionReportGrouping, type CollectionReportRecord, type LoanReconciliationGroup, type LoanReconciliationLoan, type LoanReconciliationTransaction, type PaymentReconciliationGroup, type PaymentReconciliationRecord } from '@dairyflow/domain';
import type { LocalCustomerSearchResult } from '@dairyflow/database/local-store';
import type { DairySession } from '@dairyflow/shared';
import { dairyLocalDate, formatInr } from '@dairyflow/utils';
import { getMobileStore } from './mobile-store';
import { supabase } from './supabase';

type ReportKind = 'collections' | 'payments' | 'loans';
const pageSize = 500;

function queryBounds(fromDate: string, toDate: string) {
  const start = new Date(`${fromDate}T00:00:00.000Z`);
  start.setUTCDate(start.getUTCDate() - 1);
  const end = new Date(`${toDate}T00:00:00.000Z`);
  end.setUTCDate(end.getUTCDate() + 2);
  return { start: start.toISOString(), end: end.toISOString() };
}

function csvCell(value: string, text = false): string {
  const safe = text && /^[=+\-@]/.test(value) ? `'${value}` : value;
  return `"${safe.replace(/"/g, '""')}"`;
}

function encodeCsv(rows: readonly (readonly string[])[]): string {
  return `\uFEFF${rows.map((row) => row.map((cell, index) => csvCell(cell, index === 0)).join(',')).join('\r\n')}`;
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character] ?? character);
}

export function MobileReports({ session }: { session: DairySession }) {
  const today = dairyLocalDate(new Date(), session.dairyTimezone);
  const [kind, setKind] = useState<ReportKind>('collections');
  const [fromDate, setFromDate] = useState(`${today.slice(0, 8)}01`);
  const [toDate, setToDate] = useState(today);
  const [grouping, setGrouping] = useState<CollectionReportGrouping>('customer');
  const [customerId, setCustomerId] = useState('');
  const [customers, setCustomers] = useState<readonly LocalCustomerSearchResult[]>([]);
  const [groups, setGroups] = useState<readonly CollectionReportGroup[]>([]);
  const [paymentGroups, setPaymentGroups] = useState<readonly PaymentReconciliationGroup[]>([]);
  const [loanGroups, setLoanGroups] = useState<readonly LoanReconciliationGroup[]>([]);
  const [loading, setLoading] = useState(true);
  const [working, setWorking] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const canManage = session.role === 'OWNER' || session.role === 'MANAGER';
  const validDates = /^\d{4}-\d{2}-\d{2}$/.test(fromDate) && /^\d{4}-\d{2}-\d{2}$/.test(toDate) && fromDate <= toDate;

  useEffect(() => {
    try { setCustomers(getMobileStore().listCustomers(1000)); }
    catch { setCustomers([]); }
  }, [session.dairyId, session.userId]);

  const load = useCallback(async () => {
    if (!validDates) { setError('Choose a valid date range in YYYY-MM-DD format.'); return; }
    setLoading(true); setError(''); setNotice(''); setGroups([]); setPaymentGroups([]); setLoanGroups([]);
    try {
      const network = await Network.getNetworkStateAsync().catch(() => null);
      const online = Boolean(network?.isConnected && network.isInternetReachable !== false && supabase);
      if (kind === 'collections') {
        if (online && supabase) {
          const { data, error: reportError } = await supabase.rpc('collection_report_summary', {
            p_dairy_id: session.dairyId, p_starts_on: fromDate, p_ends_on: toDate,
            p_customer_id: customerId || null, p_group_by: grouping,
          });
          if (reportError) throw new Error('The server collection report could not be loaded.');
          const rows = (data ?? []) as unknown as { report_key: string; report_label: string; collection_count: number; quantity_liters: string; gross_amount: string; loan_recovery: string; net_amount: string }[];
          setGroups(rows.map((row) => ({ key: row.report_key, label: row.report_label, collectionCount: Number(row.collection_count), quantityLiters: String(row.quantity_liters), grossAmount: String(row.gross_amount), loanRecovery: String(row.loan_recovery), netAmount: String(row.net_amount) })));
          setNotice('Complete report from the dairy server.');
        } else {
          const rows = getMobileStore().listRecentCollections(500).filter((row) => !row.voidedAt && row.collectionDate >= fromDate && row.collectionDate <= toDate && (!customerId || row.customerId === customerId));
          const records: CollectionReportRecord[] = rows.map((row) => ({
            collectionDate: row.collectionDate, customerCode: row.customerCode, customerName: row.customerName,
            shift: row.shift, milkType: row.milkType, quantityLiters: row.quantityLiters,
            grossAmount: row.grossAmount, loanRecovery: row.loanRecovery, netAmount: row.netAmount,
          }));
          setGroups(aggregateCollectionReport(records, grouping));
          setNotice('Offline report includes up to 500 recent collections cached on this phone.');
        }
      } else {
        if (!online || !supabase) throw new Error(`${kind === 'payments' ? 'Payment' : 'Loan'} reconciliation needs a server connection; financial ledgers are not cached offline.`);
        const bounds = queryBounds(fromDate, toDate);
        if (kind === 'payments') {
          type PaymentRow = { customer_id: string; amount: string; mode: string; paid_at: string; reverses_payment_id: string | null };
          const paymentRows: PaymentRow[] = [];
          for (let start = 0; ; start += pageSize) {
            const { data, error: queryError } = await supabase.from('payments')
              .select('customer_id, amount, mode, paid_at, reverses_payment_id')
              .eq('dairy_id', session.dairyId).gte('paid_at', bounds.start).lt('paid_at', bounds.end)
              .order('paid_at').range(start, start + pageSize - 1);
            if (queryError) throw new Error('The payment ledger could not be loaded from the server.');
            const page = (data ?? []) as unknown as PaymentRow[];
            paymentRows.push(...page);
            if (page.length < pageSize) break;
          }
          const ids = [...new Set(paymentRows.map((row) => row.customer_id))];
          const serverCustomers = await loadCustomerLabels(ids);
          const customerById = new Map([...customers.map((row) => [row.id, row] as const), ...serverCustomers]);
          const records: PaymentReconciliationRecord[] = paymentRows.flatMap((row) => {
            const paidOn = dairyLocalDate(new Date(row.paid_at), session.dairyTimezone);
            if (paidOn < fromDate || paidOn > toDate || (customerId && row.customer_id !== customerId)) return [];
            const customer = customerById.get(row.customer_id);
            return [{ paidOn, customerCode: customer?.customer_code ?? '—', customerName: customer?.name ?? 'Customer', mode: row.mode, amount: String(row.amount), reversal: row.reverses_payment_id !== null }];
          });
          setPaymentGroups(aggregatePaymentReconciliation(records));
          setNotice('Server ledger view separates reversed payments and calculates net receipts.');
        } else {
          type LoanRow = { id: string; customer_id: string; principal_amount: string; started_on: string };
          const loans: LoanRow[] = [];
          for (let start = 0; ; start += pageSize) {
            const { data, error: queryError } = await supabase.from('loans')
              .select('id, customer_id, principal_amount, started_on').eq('dairy_id', session.dairyId)
              .lte('started_on', toDate).order('started_on').range(start, start + pageSize - 1);
            if (queryError) throw new Error('The loan accounts could not be loaded from the server.');
            const page = (data ?? []) as unknown as LoanRow[];
            loans.push(...page);
            if (page.length < pageSize) break;
          }
          const visible = loans.filter((loan) => !customerId || loan.customer_id === customerId);
          const serverCustomers = await loadCustomerLabels([...new Set(visible.map((loan) => loan.customer_id))]);
          const customerById = new Map([...customers.map((row) => [row.id, row] as const), ...serverCustomers]);
          const reconciliationLoans: LoanReconciliationLoan[] = visible.map((loan) => {
            const customer = customerById.get(loan.customer_id);
            return { id: loan.id, customerCode: customer?.customer_code ?? '—', customerName: customer?.name ?? 'Customer', principalAmount: String(loan.principal_amount), startedOn: loan.started_on };
          });
          const transactions: LoanReconciliationTransaction[] = [];
          for (let index = 0; index < visible.length; index += 100) {
            const ids = visible.slice(index, index + 100).map((loan) => loan.id);
            for (let start = 0; ; start += pageSize) {
              const { data, error: ledgerError } = await supabase.from('loan_transactions')
                .select('loan_id, kind, amount, created_at').eq('dairy_id', session.dairyId)
                .in('loan_id', ids).lt('created_at', bounds.end).order('created_at').range(start, start + pageSize - 1);
              if (ledgerError) throw new Error('The loan transaction ledger could not be loaded from the server.');
              const page = (data ?? []) as unknown as { loan_id: string; kind: string; amount: string; created_at: string }[];
              transactions.push(...page.map((row) => ({ loanId: row.loan_id, transactionDate: dairyLocalDate(new Date(row.created_at), session.dairyTimezone), kind: row.kind, amount: String(row.amount) })));
              if (page.length < pageSize) break;
            }
          }
          setLoanGroups(aggregateLoanReconciliation(reconciliationLoans, transactions, fromDate, toDate));
          setNotice('Opening and closing balances include the server loan ledger through the selected dates.');
        }
      }
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : 'The report could not be loaded.';
      if (kind === 'collections') {
        try {
          const rows = getMobileStore().listRecentCollections(500).filter((row) => row.collectionDate >= fromDate && row.collectionDate <= toDate && (!customerId || row.customerId === customerId));
          setGroups(aggregateCollectionReport(rows.map((row) => ({ collectionDate: row.collectionDate, customerCode: row.customerCode, customerName: row.customerName, shift: row.shift, milkType: row.milkType, quantityLiters: row.quantityLiters, grossAmount: row.grossAmount, loanRecovery: row.loanRecovery, netAmount: row.netAmount })), grouping));
          setNotice(`${message} Showing up to 500 recent collections cached on this phone.`);
        } catch { setError(message); }
      } else setError(message);
    } finally { setLoading(false); }
  }, [customers, customerId, fromDate, grouping, kind, session.dairyId, session.dairyTimezone, toDate, validDates]);

  useEffect(() => { void load(); }, [load]);

  async function loadCustomerLabels(ids: readonly string[]) {
    const result = new Map<string, LocalCustomerSearchResult>();
    if (!supabase) return result;
    for (let offset = 0; offset < ids.length; offset += 100) {
      const batch = ids.slice(offset, offset + 100);
      if (!batch.length) continue;
      const { data, error: queryError } = await supabase.from('customers')
        .select('id, customer_code, name, mobile, milk_type, active').eq('dairy_id', session.dairyId).in('id', batch);
      if (queryError) throw new Error('Customer labels could not be loaded for this report.');
      for (const row of data ?? []) result.set(row.id, row as LocalCustomerSearchResult);
    }
    return result;
  }

  const totals = useMemo(() => ({
    collections: groups.reduce((sum, row) => sum + row.collectionCount, 0),
    liters: sumDecimals(groups.map((row) => row.quantityLiters)),
    gross: sumMoney(groups.map((row) => row.grossAmount)),
    recovery: sumMoney(groups.map((row) => row.loanRecovery)),
    net: sumMoney(groups.map((row) => row.netAmount)),
    payments: paymentGroups.reduce((sum, row) => sum + row.entries, 0),
    received: sumMoney(paymentGroups.map((row) => row.received)),
    reversed: sumMoney(paymentGroups.map((row) => row.reversed)),
    netReceived: sumMoney(paymentGroups.map((row) => row.netReceived)),
    loans: loanGroups.reduce((sum, row) => sum + row.loans, 0),
    opening: sumMoney(loanGroups.map((row) => row.openingBalance)),
    issued: sumMoney(loanGroups.map((row) => row.issued)),
    repayments: sumMoney(loanGroups.map((row) => row.repayments)),
    adjustments: sumMoney(loanGroups.map((row) => row.adjustments)),
    closing: sumMoney(loanGroups.map((row) => row.closingBalance)),
  }), [groups, loanGroups, paymentGroups]);
  const activeGroups = kind === 'collections' ? groups.length > 0 : kind === 'payments' ? paymentGroups.length > 0 : loanGroups.length > 0;

  const csvRows = () => kind === 'collections' ? [
    ['Group', 'Collections', 'Litres', 'Gross amount (INR)', 'Loan recovery (INR)', 'Net amount (INR)'],
    ...groups.map((row) => [row.label, String(row.collectionCount), row.quantityLiters, row.grossAmount, row.loanRecovery, row.netAmount]),
    ['TOTAL', String(totals.collections), totals.liters, totals.gross, totals.recovery, totals.net],
  ] : kind === 'payments' ? [
    ['Customer', 'Entries', 'Received (INR)', 'Reversed (INR)', 'Net receipts (INR)'],
    ...paymentGroups.map((row) => [row.label, String(row.entries), row.received, row.reversed, row.netReceived]),
    ['TOTAL', String(totals.payments), totals.received, totals.reversed, totals.netReceived],
  ] : [
    ['Customer', 'Loans', 'Opening (INR)', 'Issued (INR)', 'Repayments (INR)', 'Adjustments (INR)', 'Closing (INR)'],
    ...loanGroups.map((row) => [row.label, String(row.loans), row.openingBalance, row.issued, row.repayments, row.adjustments, row.closingBalance]),
    ['TOTAL', String(totals.loans), totals.opening, totals.issued, totals.repayments, totals.adjustments, totals.closing],
  ];

  const exportCsv = async () => {
    setWorking('csv'); setError('');
    try {
      if (!(await Sharing.isAvailableAsync())) throw new Error('File sharing is not available on this phone.');
      const file = new File(Paths.cache, `dairyflow-${kind}-report-${fromDate}-${toDate}.csv`);
      if (file.exists) file.delete();
      file.create(); file.write(encodeCsv(csvRows()));
      await Sharing.shareAsync(file.uri, { mimeType: 'text/csv', dialogTitle: 'Share DairyFlow report CSV' });
      setNotice('The report CSV is ready in the Android share sheet.');
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'The CSV could not be shared.'); }
    finally { setWorking(''); }
  };

  const printReport = async () => {
    setWorking('print'); setError('');
    try {
      const rows = csvRows();
      const table = rows.map((row, rowIndex) => `<tr>${row.map((cell) => `<${rowIndex === 0 ? 'th' : 'td'}>${escapeHtml(cell)}</${rowIndex === 0 ? 'th' : 'td'}>`).join('')}</tr>`).join('');
      const html = `<!doctype html><html><head><meta charset="utf-8"><title>DairyFlow ${kind} report</title><style>@page{size:A4;margin:14mm}body{font-family:Arial,sans-serif;color:#243247;font-size:10pt}h1{font-size:18pt}p{color:#66758a}table{width:100%;border-collapse:collapse}th,td{padding:7px;border:1px solid #dce2eb;text-align:left}th{background:#eef2f8}tr:last-child{font-weight:bold;background:#f5f7fa}</style></head><body><h1>DairyFlow · ${escapeHtml(kind)} report</h1><p>${escapeHtml(session.dairyName)} · ${escapeHtml(fromDate)} — ${escapeHtml(toDate)}</p><table>${table}</table></body></html>`;
      await Print.printAsync({ html });
      setNotice('The report print dialog is ready; select a printer or save as PDF.');
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'The report could not be sent to print.'); }
    finally { setWorking(''); }
  };

  if (!canManage) return <View style={styles.panel}><Text style={styles.title}>Reports</Text><Text style={styles.error}>Collection and reconciliation reports require owner or manager access.</Text></View>;
  return <View style={styles.panel}>
    <View style={styles.heading}><View style={styles.headingCopy}><Text style={styles.title}>Reports</Text><Text style={styles.subtitle}>Collection totals and audited financial reconciliation.</Text></View><Pressable accessibilityLabel="Refresh report" disabled={loading} onPress={() => void load()} style={styles.refresh}><RefreshCw color="#425ff0" size={17} /></Pressable></View>
    <View style={styles.kindRow}>{(['collections', 'payments', 'loans'] as const).map((item) => <Pressable key={item} accessibilityRole="tab" accessibilityState={{ selected: kind === item }} onPress={() => setKind(item)} style={[styles.kindButton, kind === item && styles.kindSelected]}><Text style={[styles.kindText, kind === item && styles.kindTextSelected]}>{item === 'collections' ? 'Collections' : item === 'payments' ? 'Payments' : 'Loans'}</Text></Pressable>)}</View>
    <View style={styles.dateRow}><DateInput label="From" value={fromDate} onChange={setFromDate} /><DateInput label="To" value={toDate} onChange={setToDate} /></View>
    <Text style={styles.label}>Customer</Text><ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.customerRow}><Pill label="All customers" selected={!customerId} onPress={() => setCustomerId('')} />{customers.map((row) => <Pill key={row.id} label={`${row.customer_code} · ${row.name}`} selected={customerId === row.id} onPress={() => setCustomerId(row.id)} />)}</ScrollView>
    {kind === 'collections' ? <><Text style={styles.label}>Group by</Text><View style={styles.kindRow}>{(['customer', 'date', 'shift', 'milkType'] as const).map((item) => <Pill key={item} label={item === 'milkType' ? 'Milk type' : item[0]!.toUpperCase() + item.slice(1)} selected={grouping === item} onPress={() => setGrouping(item)} />)}</View></> : null}
    <Pressable disabled={!validDates || loading} onPress={() => void load()} style={[styles.runButton, (!validDates || loading) && styles.disabled]}><Text style={styles.runText}>{loading ? 'Loading report…' : 'Run report'}</Text></Pressable>
    {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}{notice ? <Text style={styles.notice}>{notice}</Text> : null}
    {loading ? <View style={styles.loading}><ActivityIndicator color="#425ff0" /><Text style={styles.subtitle}>Loading report data…</Text></View> : <>
      {kind === 'collections' ? <Summary rows={[["Collections", String(totals.collections)], ["Milk supplied", `${totals.liters} L`], ["Gross", formatInr(totals.gross)], ["Loan recovery", formatInr(totals.recovery)], ["Net payable", formatInr(totals.net)]]} />
        : kind === 'payments' ? <Summary rows={[["Payment entries", String(totals.payments)], ["Received", formatInr(totals.received)], ["Reversed", formatInr(totals.reversed)], ["Net receipts", formatInr(totals.netReceived)]]} />
          : <Summary rows={[["Loan accounts", String(totals.loans)], ["Opening balance", formatInr(totals.opening)], ["Issued", formatInr(totals.issued)], ["Repayments", formatInr(totals.repayments)], ["Adjustments", formatInr(totals.adjustments)], ["Closing balance", formatInr(totals.closing)]]} />}
      <View style={styles.resultCard}><Text style={styles.resultTitle}>{kind === 'collections' ? 'Collection groups' : kind === 'payments' ? 'Payment reconciliation by customer' : 'Loan balance reconciliation by customer'}</Text>
        {kind === 'collections' ? groups.map((row) => <ReportRow key={row.key} label={row.label} detail={`${row.collectionCount} entries · ${row.quantityLiters} L · Gross ${formatInr(row.grossAmount)} · Recovery ${formatInr(row.loanRecovery)}`} amount={formatInr(row.netAmount)} />)
          : kind === 'payments' ? paymentGroups.map((row) => <ReportRow key={row.key} label={row.label} detail={`${row.entries} entries · Reversed ${formatInr(row.reversed)}`} amount={formatInr(row.netReceived)} />)
            : loanGroups.map((row) => <ReportRow key={row.key} label={row.label} detail={`${row.loans} loan(s) · Issued ${formatInr(row.issued)} · Repayments ${formatInr(row.repayments)}`} amount={formatInr(row.closingBalance)} />)}
        {!activeGroups ? <Text style={styles.empty}>No records were found for this report and date range.</Text> : null}
      </View>
      <View style={styles.actions}><Pressable disabled={!activeGroups || Boolean(working)} onPress={() => void printReport()} style={[styles.action, (!activeGroups || Boolean(working)) && styles.disabled]}><Printer color="#425ff0" size={15} /><Text style={styles.actionText}>{working === 'print' ? 'Preparing…' : 'Print / PDF'}</Text></Pressable><Pressable disabled={!activeGroups || Boolean(working)} onPress={() => void exportCsv()} style={[styles.action, (!activeGroups || Boolean(working)) && styles.disabled]}><Download color="#425ff0" size={15} /><Text style={styles.actionText}>{working === 'csv' ? 'Preparing…' : 'Share CSV'}</Text></Pressable></View>
    </>}
  </View>;
}

function DateInput({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return <View style={styles.dateField}><Text style={styles.label}>{label} · YYYY-MM-DD</Text><TextInput accessibilityLabel={`${label} date`} autoCapitalize="none" value={value} onChangeText={onChange} style={styles.input} placeholder="YYYY-MM-DD" /></View>;
}

function Pill({ label, selected, onPress }: { label: string; selected: boolean; onPress: () => void }) {
  return <Pressable accessibilityRole="button" accessibilityState={{ selected }} onPress={onPress} style={[styles.pill, selected && styles.pillSelected]}><Text numberOfLines={1} style={[styles.pillText, selected && styles.pillTextSelected]}>{label}</Text></Pressable>;
}

function Summary({ rows }: { rows: readonly [string, string][] }) {
  return <View style={styles.summaryGrid}>{rows.map(([label, value]) => <View key={label} style={styles.summaryItem}><Text style={styles.summaryLabel}>{label}</Text><Text numberOfLines={1} style={styles.summaryValue}>{value}</Text></View>)}</View>;
}

function ReportRow({ label, detail, amount }: { label: string; detail: string; amount: string }) {
  return <View style={styles.reportRow}><View style={styles.reportInfo}><Text style={styles.reportLabel}>{label}</Text><Text style={styles.reportDetail}>{detail}</Text></View><Text style={styles.reportAmount}>{amount}</Text></View>;
}

const styles = StyleSheet.create({
  panel: { padding: 15, borderRadius: 13, borderWidth: 1, borderColor: '#e8ecf2', backgroundColor: '#fff' },
  heading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 9 }, headingCopy: { flex: 1 }, title: { color: '#202d45', fontSize: 16, fontWeight: '800' }, subtitle: { color: '#8793a6', fontSize: 10, lineHeight: 15, marginTop: 5 },
  refresh: { minWidth: 40, minHeight: 40, alignItems: 'center', justifyContent: 'center', borderRadius: 9, backgroundColor: '#eef2ff' },
  kindRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 12 }, kindButton: { minHeight: 36, justifyContent: 'center', paddingHorizontal: 10, borderRadius: 8, backgroundColor: '#f2f4f8' }, kindSelected: { backgroundColor: '#e9eeff' }, kindText: { color: '#708098', fontSize: 9, fontWeight: '700' }, kindTextSelected: { color: '#3b58e7' },
  dateRow: { flexDirection: 'row', gap: 8, marginTop: 8 }, dateField: { flex: 1 }, label: { color: '#56647b', fontSize: 9, fontWeight: '700', marginTop: 10 }, input: { height: 40, borderRadius: 8, borderWidth: 1, borderColor: '#dfe4ec', paddingHorizontal: 9, marginTop: 5, color: '#1b263d', fontSize: 10 },
  customerRow: { gap: 6, paddingTop: 5, paddingRight: 12 }, pill: { maxWidth: 190, minHeight: 33, justifyContent: 'center', paddingHorizontal: 9, borderRadius: 8, backgroundColor: '#f2f4f8' }, pillSelected: { backgroundColor: '#e9eeff' }, pillText: { color: '#708098', fontSize: 8, fontWeight: '700' }, pillTextSelected: { color: '#3b58e7' },
  runButton: { minHeight: 43, alignItems: 'center', justifyContent: 'center', marginTop: 12, borderRadius: 9, backgroundColor: '#365cf5' }, runText: { color: '#fff', fontSize: 11, fontWeight: '700' }, disabled: { opacity: .5 }, error: { color: '#ad4b4b', fontSize: 10, lineHeight: 15, marginTop: 10 }, notice: { color: '#65758e', fontSize: 9, lineHeight: 14, padding: 9, borderRadius: 8, backgroundColor: '#f5f7fb', marginTop: 10 }, loading: { minHeight: 110, alignItems: 'center', justifyContent: 'center', gap: 8 },
  summaryGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 7, marginTop: 12 }, summaryItem: { width: '48%', minHeight: 55, justifyContent: 'center', paddingHorizontal: 9, borderRadius: 8, backgroundColor: '#f7f8fc' }, summaryLabel: { color: '#8290a4', fontSize: 8 }, summaryValue: { color: '#24324a', fontSize: 12, fontWeight: '800', marginTop: 4 }, resultCard: { marginTop: 12, padding: 10, borderWidth: 1, borderColor: '#edf0f5', borderRadius: 9 }, resultTitle: { color: '#354158', fontSize: 10, fontWeight: '800', marginBottom: 5 }, reportRow: { minHeight: 57, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, borderBottomWidth: 1, borderBottomColor: '#edf0f5' }, reportInfo: { flex: 1 }, reportLabel: { color: '#354158', fontSize: 9, fontWeight: '700' }, reportDetail: { color: '#8793a6', fontSize: 8, lineHeight: 12, marginTop: 3 }, reportAmount: { color: '#24324a', fontSize: 9, fontWeight: '800' }, empty: { color: '#8793a6', fontSize: 9, marginTop: 10 }, actions: { flexDirection: 'row', gap: 8, marginTop: 10 }, action: { minHeight: 42, flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, borderRadius: 9, backgroundColor: '#eef2ff' }, actionText: { color: '#405dec', fontSize: 9, fontWeight: '700' },
});
