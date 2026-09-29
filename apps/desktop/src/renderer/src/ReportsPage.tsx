import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertCircle, Download, LoaderCircle, Printer, RefreshCw, Search } from 'lucide-react';
import { aggregateCollectionReport, sumDecimals, sumMoney, type CollectionReportGroup, type CollectionReportGrouping, type CollectionReportRecord } from '@dairyflow/domain';
import { dairyLocalDate, formatInr } from '@dairyflow/utils';
import type { DairySession } from '@dairyflow/shared';
import type { LocalCustomerSearchResult } from '@dairyflow/database';
import { supabase } from './supabase.js';

interface ReportCollection extends CollectionReportRecord {
  id: string;
  receiptNumber: string;
  customerId: string;
  syncStatus: string;
}

const today = dairyLocalDate();
const firstDayOfMonth = `${today.slice(0, 8)}01`;

export function ReportsPage({ session }: { session: DairySession }) {
  const [fromDate, setFromDate] = useState(firstDayOfMonth);
  const [toDate, setToDate] = useState(today);
  const [customerId, setCustomerId] = useState('');
  const [grouping, setGrouping] = useState<CollectionReportGrouping>('customer');
  const [records, setRecords] = useState<readonly ReportCollection[]>([]);
  const [serverGroups, setServerGroups] = useState<readonly CollectionReportGroup[] | null>(null);
  const [customers, setCustomers] = useState<readonly LocalCustomerSearchResult[]>([]);
  const [cached, setCached] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const canManage = session.role === 'OWNER' || session.role === 'MANAGER';

  const load = useCallback(async () => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fromDate) || !/^\d{4}-\d{2}-\d{2}$/.test(toDate) || fromDate > toDate) {
      setError('Choose a valid report date range.');
      return;
    }
    setLoading(true); setError(''); setNotice('');
    try {
      const cachedCustomers = await window.dairyFlow.local.listCustomers();
      setCustomers(cachedCustomers);
      if (supabase && navigator.onLine) {
        const { data, error: queryError } = await supabase.rpc('collection_report_summary', {
          p_dairy_id: session.dairyId, p_starts_on: fromDate, p_ends_on: toDate,
          p_customer_id: customerId || null, p_group_by: grouping,
        });
        if (queryError) throw new Error('The server report could not be loaded.');
        const rows = (data ?? []) as unknown as {
          report_key: string; report_label: string; collection_count: number;
          quantity_liters: string; gross_amount: string; loan_recovery: string; net_amount: string;
        }[];
        setServerGroups(rows.map((row) => ({
          key: row.report_key, label: row.report_label, collectionCount: Number(row.collection_count),
          quantityLiters: String(row.quantity_liters), grossAmount: String(row.gross_amount),
          loanRecovery: String(row.loan_recovery), netAmount: String(row.net_amount),
        })));
        setRecords([]); setCached(false);
      } else {
        const localRows = await window.dairyFlow.local.listCollections(500, 0);
        setRecords(localRows.filter((row) => row.collectionDate >= fromDate && row.collectionDate <= toDate && (!customerId || row.customerId === customerId)).map((row) => ({
          id: row.id, receiptNumber: row.receiptNumber, customerId: row.customerId,
          collectionDate: row.collectionDate, customerCode: row.customerCode, customerName: row.customerName,
          shift: row.shift, milkType: row.milkType, quantityLiters: row.quantityLiters,
          grossAmount: row.grossAmount, loanRecovery: row.loanRecovery, netAmount: row.netAmount,
          syncStatus: row.syncStatus,
        })));
        setServerGroups(null);
        setCached(true);
        setNotice('Offline report uses up to 500 recent records cached on this device. Reconnect for the complete server report.');
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'The report could not be loaded.');
      setServerGroups(null);
      try {
        const localRows = await window.dairyFlow.local.listCollections(500, 0);
        setRecords(localRows.filter((row) => row.collectionDate >= fromDate && row.collectionDate <= toDate && (!customerId || row.customerId === customerId)).map((row) => ({
          id: row.id, receiptNumber: row.receiptNumber, customerId: row.customerId,
          collectionDate: row.collectionDate, customerCode: row.customerCode, customerName: row.customerName,
          shift: row.shift, milkType: row.milkType, quantityLiters: row.quantityLiters,
          grossAmount: row.grossAmount, loanRecovery: row.loanRecovery, netAmount: row.netAmount,
          syncStatus: row.syncStatus,
        })));
        setCached(true);
      } catch { setRecords([]); }
    } finally { setLoading(false); }
  }, [customerId, fromDate, grouping, session.dairyId, toDate]);

  useEffect(() => { if (canManage) void load(); }, [canManage, load]);

  const groups = useMemo(() => serverGroups ?? aggregateCollectionReport(records, grouping), [records, grouping, serverGroups]);
  const totals = useMemo(() => ({
    count: groups.reduce((total, row) => total + row.collectionCount, 0),
    liters: sumDecimals(groups.map((row) => row.quantityLiters)),
    gross: sumMoney(groups.map((row) => row.grossAmount)),
    recovery: sumMoney(groups.map((row) => row.loanRecovery)),
    net: sumMoney(groups.map((row) => row.netAmount)),
  }), [groups]);

  const exportCsv = () => {
    const values = [
      ['Group', 'Collections', 'Litres', 'Gross amount (INR)', 'Loan recovery (INR)', 'Net amount (INR)'],
      ...groups.map((row) => [row.label, String(row.collectionCount), row.quantityLiters, row.grossAmount, row.loanRecovery, row.netAmount]),
      ['TOTAL', String(totals.count), totals.liters, totals.gross, totals.recovery, totals.net],
    ];
    const csv = values.map((row) => row.map((value, index) => csvCell(value, index === 0)).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url; link.download = `dairyflow-collection-report-${fromDate}-${toDate}.csv`;
    document.body.appendChild(link); link.click(); link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const groupLabel = grouping === 'customer' ? 'Customer' : grouping === 'date' ? 'Collection date' : grouping === 'shift' ? 'Shift' : 'Milk type';

  if (!canManage) return <section className="module-page"><div className="inline-error">Reports require owner or manager access.</div></section>;

  return (
    <section className="module-page report-page">
      <div className="collection-page-heading"><div><div className="eyebrow">ANALYTICS & EXPORTS</div><h1>Reports</h1><p>Collection totals use the same recorded financial values as receipts and settlements.</p></div><button className="refresh-button" onClick={() => void load()} disabled={loading}><RefreshCw size={14} className={loading ? 'spin' : ''} /> Refresh</button></div>
      {error && <div className="inline-error" role="alert"><AlertCircle size={15} />{error}</div>}
      {notice && <div className="module-info"><span className={cached ? 'offline-dot' : 'online-dot'} />{notice}</div>}
      <section className="panel report-controls">
        <div className="report-filter-row">
          <label className="field-label">From<input type="date" value={fromDate} max={toDate} onChange={(event) => setFromDate(event.target.value)} /></label>
          <label className="field-label">To<input type="date" value={toDate} min={fromDate} onChange={(event) => setToDate(event.target.value)} /></label>
          <label className="field-label">Customer<select value={customerId} onChange={(event) => setCustomerId(event.target.value)}><option value="">All customers</option>{customers.map((customer) => <option value={customer.id} key={customer.id}>{customer.customer_code} · {customer.name}</option>)}</select></label>
          <label className="field-label">Group by<select value={grouping} onChange={(event) => setGrouping(event.target.value as CollectionReportGrouping)}><option value="customer">Customer</option><option value="date">Date</option><option value="shift">Shift</option><option value="milkType">Milk type</option></select></label>
          <button className="primary-button" onClick={() => void load()} disabled={loading}><Search size={14} /> Run report</button>
        </div>
      </section>
      <section className="report-summary-grid" aria-label="Collection report totals">
        <ReportMetric label="Collections" value={String(totals.count)} />
        <ReportMetric label="Milk supplied" value={`${totals.liters} L`} />
        <ReportMetric label="Gross amount" value={formatInr(totals.gross)} />
        <ReportMetric label="Loan recovery" value={formatInr(totals.recovery)} />
        <ReportMetric label="Net payable" value={formatInr(totals.net)} />
      </section>
      <section className="panel module-panel report-results">
        <div className="panel-heading"><div><h2>Collection report by {groupLabel.toLowerCase()}</h2><p>{totals.count} collection row(s) · {fromDate.split('-').reverse().join('/')} – {toDate.split('-').reverse().join('/')}{cached ? ' · device cache' : ' · server data'}</p></div><div className="report-actions"><button className="refresh-button" disabled={!groups.length} onClick={() => window.print()}><Printer size={14} /> Print / PDF</button><button className="refresh-button" disabled={!groups.length} onClick={exportCsv}><Download size={14} /> Export CSV</button></div></div>
        {loading && !records.length ? <div className="collection-loading"><LoaderCircle className="spin" size={19} /> Loading collection report…</div>
          : groups.length ? <div className="module-table-wrap"><table className="module-table report-table"><thead><tr><th>{groupLabel}</th><th>Entries</th><th>Litres</th><th>Gross amount</th><th>Loan recovery</th><th>Net payable</th></tr></thead><tbody>{groups.map((row) => <tr key={row.key}><td className="customer-code-cell">{row.label}</td><td>{row.collectionCount}</td><td>{row.quantityLiters} L</td><td>{formatInr(row.grossAmount)}</td><td>{formatInr(row.loanRecovery)}</td><td className="amount-cell">{formatInr(row.netAmount)}</td></tr>)}<tr className="report-total-row"><td>Total</td><td>{totals.count}</td><td>{totals.liters} L</td><td>{formatInr(totals.gross)}</td><td>{formatInr(totals.recovery)}</td><td>{formatInr(totals.net)}</td></tr></tbody></table></div>
            : <div className="empty-state"><span className="empty-icon"><Search size={19} /></span><strong>No collections in this date range</strong><p>Choose another date range or clear the customer filter.</p></div>}
      </section>
    </section>
  );
}

function ReportMetric({ label, value }: { label: string; value: string }) {
  return <article className="report-metric"><span>{label}</span><strong>{value}</strong></article>;
}

function csvCell(value: string, untrustedText = false): string {
  const safeValue = untrustedText && /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return `"${safeValue.replaceAll('"', '""')}"`;
}
