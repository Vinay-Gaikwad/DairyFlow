import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertCircle, FileText, LoaderCircle, RefreshCw } from 'lucide-react';
import { sumDecimals, sumMoney } from '@dairyflow/domain';
import { displayReceiptNumber, dairyLocalDate, formatDairyDateTime, formatInr } from '@dairyflow/utils';
import type { DairySession } from '@dairyflow/shared';
import type { SavedLocalCollection } from '@dairyflow/database';
import type { CollectionReportPdfModel } from '@dairyflow/printing';
import { supabase } from './supabase.js';

type ReportPeriod = 'DAILY' | 'WEEKLY' | 'MONTHLY';
const pageSize = 500;

function isoDate(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function periodRange(period: ReportPeriod, day: string, startsOn: string, endsOn: string) {
  return period === 'DAILY' ? { startsOn: day, endsOn: day } : { startsOn, endsOn };
}

function displayTime(value: string): string {
  const [hourText = '00', minute = '00'] = value.split(':');
  const hour = Number(hourText);
  if (hour < 0 || hour > 23) return value;
  return `${String(hour % 12 || 12).padStart(2, '0')}:${minute} ${hour < 12 ? 'AM' : 'PM'}`;
}

export function ReportsPage({ session }: { session: DairySession }) {
  const today = dairyLocalDate(new Date(), session.dairyTimezone);
  const [period, setPeriod] = useState<ReportPeriod>('DAILY');
  const [day, setDay] = useState(today);
  const [fromDate, setFromDate] = useState(`${today.slice(0, 8)}01`);
  const [toDate, setToDate] = useState(today);
  const [rows, setRows] = useState<readonly SavedLocalCollection[]>([]);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState('');
  const [source, setSource] = useState<'server' | 'device'>('server');
  const range = useMemo(() => periodRange(period, day, fromDate, toDate), [period, day, fromDate, toDate]);

  const load = useCallback(async () => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(range.startsOn) || !/^\d{4}-\d{2}-\d{2}$/.test(range.endsOn) || range.startsOn > range.endsOn) {
      setError('Choose a valid report date range.');
      setRows([]);
      return;
    }
    setLoading(true); setError('');
    try {
      if (supabase && navigator.onLine) {
        type RemoteCollection = {
          id: string; receipt_number: string; customer_id: string; collection_date: string;
          collection_time: string; shift: string; milk_type: string; quantity_liters: string;
          fat: string; snf: string | null; clr: string | null; rate: string; gross_amount: string;
          bonus: string; reduction: string; loan_recovery: string; other_adjustment: string;
          net_amount: string; rate_chart_version: number; voided_at: string | null;
          customers: { customer_code: string; name: string } | null;
        };
        const allRows: RemoteCollection[] = [];
        for (let start = 0; ; start += pageSize) {
          const { data, error: queryError } = await supabase.from('milk_collections')
            .select('id, receipt_number, customer_id, collection_date, collection_time, shift, milk_type, quantity_liters, fat, snf, clr, rate, gross_amount, bonus, reduction, loan_recovery, other_adjustment, net_amount, rate_chart_version, voided_at, customers(customer_code, name)')
            .eq('dairy_id', session.dairyId).gte('collection_date', range.startsOn).lte('collection_date', range.endsOn)
            .order('collection_date').order('collection_time').order('receipt_number')
            .range(start, start + pageSize - 1);
          if (queryError) throw new Error('Collection details could not be loaded from the dairy server.');
          const page = (data ?? []) as unknown as RemoteCollection[];
          allRows.push(...page);
          if (page.length < pageSize) break;
        }
        setRows(allRows.filter((row) => !row.voided_at).map((row) => ({
          id: row.id, receiptNumber: row.receipt_number, customerId: row.customer_id,
          customerCode: row.customers?.customer_code ?? '—', customerName: row.customers?.name ?? 'Customer',
          collectionDate: row.collection_date, collectionTime: row.collection_time, shift: row.shift,
          milkType: row.milk_type, quantityLiters: String(row.quantity_liters), fat: String(row.fat),
          snf: row.snf === null ? null : String(row.snf), clr: row.clr === null ? null : String(row.clr),
          rate: String(row.rate), grossAmount: String(row.gross_amount), bonus: String(row.bonus),
          reduction: String(row.reduction), loanRecovery: String(row.loan_recovery),
          otherAdjustment: String(row.other_adjustment), netAmount: String(row.net_amount),
          rateChartVersion: row.rate_chart_version, syncStatus: 'SYNCED', voidedAt: row.voided_at,
        })));
        setSource('server');
      } else {
        const allRows: SavedLocalCollection[] = [];
        for (let offset = 0; ; offset += pageSize) {
          const page = await window.dairyFlow.local.listCollections(pageSize, offset, { fromDate: range.startsOn, toDate: range.endsOn });
          allRows.push(...page);
          if (page.length < pageSize) break;
        }
        setRows(allRows.filter((row) => !row.voidedAt));
        setSource('device');
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Collection report could not be loaded.');
      try {
        const allRows: SavedLocalCollection[] = [];
        for (let offset = 0; ; offset += pageSize) {
          const page = await window.dairyFlow.local.listCollections(pageSize, offset, { fromDate: range.startsOn, toDate: range.endsOn });
          allRows.push(...page);
          if (page.length < pageSize) break;
        }
        setRows(allRows.filter((row) => !row.voidedAt));
        setSource('device');
      } catch { setRows([]); }
    } finally { setLoading(false); }
  }, [range.endsOn, range.startsOn, session.dairyId]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    const onDataChanged = () => { void load(); };
    window.addEventListener('dairyflow:data-changed', onDataChanged);
    window.addEventListener('dairyflow:reference-data-refreshed', onDataChanged);
    return () => {
      window.removeEventListener('dairyflow:data-changed', onDataChanged);
      window.removeEventListener('dairyflow:reference-data-refreshed', onDataChanged);
    };
  }, [load]);

  const totals = useMemo(() => ({
    count: rows.length,
    liters: sumDecimals(rows.map((row) => row.quantityLiters)),
    gross: sumMoney(rows.map((row) => row.grossAmount)),
    bonus: sumMoney(rows.map((row) => row.bonus)),
    reduction: sumMoney(rows.map((row) => row.reduction).concat(rows.map((row) => row.loanRecovery))),
    net: sumMoney(rows.map((row) => row.netAmount)),
  }), [rows]);

  const pdfModel: CollectionReportPdfModel = {
    dairyName: session.dairyName, dairyCode: session.dairyCode,
    periodLabel: period === 'DAILY' ? 'Daily report' : period === 'WEEKLY' ? 'Weekly report' : 'Monthly report',
    startsOn: range.startsOn.split('-').reverse().join('/'),
    endsOn: range.endsOn.split('-').reverse().join('/'),
    generatedAt: formatDairyDateTime(new Date(), session.dairyTimezone),
    rows: rows.map((row) => ({
      receiptNumber: displayReceiptNumber(row.receiptNumber),
      date: row.collectionDate.split('-').reverse().join('/'), time: displayTime(row.collectionTime),
      customerCode: row.customerCode, customerName: row.customerName,
      shift: row.shift === 'MORNING' ? 'Morning' : 'Evening', milkType: row.milkType,
      quantityLiters: row.quantityLiters, fat: row.fat, snf: row.snf, clr: row.clr,
      rate: row.rate, grossAmount: row.grossAmount, bonus: row.bonus,
      reduction: sumMoney([row.reduction, row.loanRecovery]), netAmount: row.netAmount,
    })),
    totalLiters: totals.liters, grossAmount: totals.gross, bonus: totals.bonus,
    reduction: totals.reduction, netAmount: totals.net,
  };

  const exportPdf = async () => {
    setExporting(true); setError('');
    try {
      const status = await window.dairyFlow.exportCollectionReportPdf(pdfModel);
      if (status === 'FAILED') setError('The collection report PDF could not be created.');
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'The collection report PDF could not be created.'); }
    finally { setExporting(false); }
  };

  const periodChanged = (next: ReportPeriod) => {
    setPeriod(next);
    if (next === 'WEEKLY') {
      const end = new Date(`${today}T12:00:00`); const start = new Date(end); start.setDate(start.getDate() - 6);
      setFromDate(isoDate(start)); setToDate(today);
    } else if (next === 'MONTHLY') {
      setFromDate(`${today.slice(0, 8)}01`); setToDate(today);
    }
  };

  return <section className="module-page report-page">
    <div className="collection-page-heading"><div><div className="eyebrow">COLLECTIONS</div><h1>Reports</h1><p>Daily, weekly and monthly collection details, refreshed from the dairy data.</p></div><button className="refresh-button" onClick={() => void load()} disabled={loading}><RefreshCw size={14} className={loading ? 'spin' : ''} /> Refresh</button></div>
    {error && <div className="inline-error" role="alert"><AlertCircle size={15} />{error}</div>}
    <section className="panel report-controls"><div className="report-filter-row">
      <label className="field-label">Report type<select value={period} onChange={(event) => periodChanged(event.target.value as ReportPeriod)}><option value="DAILY">Daily</option><option value="WEEKLY">Weekly</option><option value="MONTHLY">Monthly</option></select></label>
      {period === 'DAILY' ? <label className="field-label">Date<input type="date" value={day} onChange={(event) => setDay(event.target.value)} /></label> : <><label className="field-label">From date<input type="date" value={fromDate} max={toDate} onChange={(event) => setFromDate(event.target.value)} /></label><label className="field-label">To date<input type="date" value={toDate} min={fromDate} onChange={(event) => setToDate(event.target.value)} /></label></>}
      <button className="primary-button" onClick={() => void load()} disabled={loading}><RefreshCw size={14} /> Run report</button>
    </div></section>
    <section className="report-summary-grid"><Metric label="Collections" value={String(totals.count)} /><Metric label="Milk supplied" value={`${totals.liters} L`} /><Metric label="Gross amount" value={formatInr(totals.gross)} /><Metric label="Bonus" value={formatInr(totals.bonus)} /><Metric label="Reduction" value={formatInr(totals.reduction)} /><Metric label="Net payable" value={formatInr(totals.net)} /></section>
    <section className="panel module-panel report-results">
      <div className="panel-heading"><div><h2>{period === 'DAILY' ? 'Daily collection details' : period === 'WEEKLY' ? 'Weekly collection details' : 'Monthly collection details'}</h2><p>{range.startsOn.split('-').reverse().join('/')} – {range.endsOn.split('-').reverse().join('/')} · {rows.length} entries · {source === 'server' ? 'server data' : 'device data'}</p></div><div className="report-actions"><button className="refresh-button" disabled={!rows.length || exporting} onClick={() => void exportPdf()}>{exporting ? <LoaderCircle size={14} className="spin" /> : <FileText size={14} />} Export PDF</button></div></div>
      {loading ? <div className="collection-loading"><LoaderCircle className="spin" size={19} /> Loading every collection in this period…</div> : rows.length ? <div className="module-table-wrap"><table className="module-table report-table collection-report-table"><thead><tr><th>Receipt</th><th>Date / time</th><th>Customer</th><th>Shift</th><th>Milk</th><th>Qty L</th><th>FAT</th><th>SNF</th><th>CLR</th><th>Rate</th><th>Gross</th><th>Bonus</th><th>Reduction</th><th>Net payable</th></tr></thead><tbody>{rows.map((row) => <tr key={row.id}><td className="customer-code-cell">{displayReceiptNumber(row.receiptNumber)}</td><td>{row.collectionDate.split('-').reverse().join('/')}<small>{displayTime(row.collectionTime)}</small></td><td>{row.customerCode}<small>{row.customerName}</small></td><td>{row.shift === 'MORNING' ? 'Morning' : 'Evening'}</td><td>{row.milkType}</td><td>{row.quantityLiters}</td><td>{row.fat}</td><td>{row.snf ?? '—'}</td><td>{row.clr ?? '—'}</td><td>{formatInr(row.rate)}</td><td>{formatInr(row.grossAmount)}</td><td>{formatInr(row.bonus)}</td><td>{formatInr(sumMoney([row.reduction, row.loanRecovery]))}</td><td className="amount-cell">{formatInr(row.netAmount)}</td></tr>)}<tr className="report-total-row"><td colSpan={5}>Total · {rows.length} entries</td><td>{totals.liters} L</td><td colSpan={4}></td><td>{formatInr(totals.gross)}</td><td>{formatInr(totals.bonus)}</td><td>{formatInr(totals.reduction)}</td><td>{formatInr(totals.net)}</td></tr></tbody></table></div> : <div className="empty-state"><FileText size={21} /><strong>No collections in this period</strong><p>Choose another report date or date range.</p></div>}
    </section>
  </section>;
}

function Metric({ label, value }: { label: string; value: string }) {
  return <article className="report-metric"><span>{label}</span><strong>{value}</strong></article>;
}
