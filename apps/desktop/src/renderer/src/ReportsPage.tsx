import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertCircle, Download, LoaderCircle, Printer, RefreshCw, Search } from 'lucide-react';
import { aggregateCollectionReport, aggregateLoanReconciliation, aggregatePaymentReconciliation, sumDecimals, sumMoney, type CollectionReportGroup, type CollectionReportGrouping, type CollectionReportRecord, type LoanReconciliationGroup, type LoanReconciliationLoan, type LoanReconciliationTransaction, type PaymentReconciliationGroup, type PaymentReconciliationRecord } from '@dairyflow/domain';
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

export function ReportsPage({ session }: { session: DairySession }) {
  const [reportKind, setReportKind] = useState<'collections' | 'payments' | 'loans'>('collections');
  const today = dairyLocalDate(new Date(), session.dairyTimezone);
  const [fromDate, setFromDate] = useState(() => `${today.slice(0, 8)}01`);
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
        setRecords(localRows.filter((row) => !row.voidedAt && row.collectionDate >= fromDate && row.collectionDate <= toDate && (!customerId || row.customerId === customerId)).map((row) => ({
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
        setRecords(localRows.filter((row) => !row.voidedAt && row.collectionDate >= fromDate && row.collectionDate <= toDate && (!customerId || row.customerId === customerId)).map((row) => ({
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

  useEffect(() => { if (canManage && reportKind === 'collections') void load(); }, [canManage, load, reportKind]);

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

  if (reportKind !== 'collections') return <FinancialReconciliationReport
    key={reportKind}
    kind={reportKind}
    session={session}
    onKindChange={setReportKind}
  />;

  return (
    <section className="module-page report-page">
      <div className="collection-page-heading"><div><div className="eyebrow">ANALYTICS & EXPORTS</div><h1>Reports</h1><p>Collection totals use the same recorded financial values as receipts and settlements.</p></div><button className="refresh-button" onClick={() => void load()} disabled={loading}><RefreshCw size={14} className={loading ? 'spin' : ''} /> Refresh</button></div>
      <ReportKindTabs selected={reportKind} onSelect={setReportKind} />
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

function FinancialReconciliationReport({
  kind, session, onKindChange,
}: {
  kind: 'payments' | 'loans'; session: DairySession;
  onKindChange: (value: 'collections' | 'payments' | 'loans') => void;
}) {
  const today = dairyLocalDate(new Date(), session.dairyTimezone);
  const [fromDate, setFromDate] = useState(() => `${today.slice(0, 8)}01`);
  const [toDate, setToDate] = useState(today);
  const [customerId, setCustomerId] = useState('');
  const [customers, setCustomers] = useState<readonly LocalCustomerSearchResult[]>([]);
  const [paymentGroups, setPaymentGroups] = useState<readonly PaymentReconciliationGroup[]>([]);
  const [loanGroups, setLoanGroups] = useState<readonly LoanReconciliationGroup[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fromDate) || !/^\d{4}-\d{2}-\d{2}$/.test(toDate) || fromDate > toDate) {
      setError('Choose a valid report date range.');
      return;
    }
    setLoading(true); setError(''); setNotice('');
    setPaymentGroups([]); setLoanGroups([]);
    try {
      if (!supabase || !navigator.onLine) {
        throw new Error(`${kind === 'payments' ? 'Payment' : 'Loan'} reconciliation requires a server connection; this financial ledger is not cached on this device.`);
      }
      const customerRows = await window.dairyFlow.local.listCustomers();
      setCustomers(customerRows);
      const customerById = new Map(customerRows.map((customer) => [customer.id, customer]));
      const bounds = reportQueryBounds(fromDate, toDate);

      if (kind === 'payments') {
        type PaymentRow = {
          id: string; customer_id: string; amount: string; mode: string; paid_at: string;
          reverses_payment_id: string | null;
          customers: { customer_code: string; name: string } | null;
        };
        const allRows: PaymentRow[] = [];
        for (let start = 0; ; start += reportPageSize) {
          const { data, error: queryError } = await supabase.from('payments')
            .select('id, customer_id, amount, mode, paid_at, reverses_payment_id, customers(customer_code, name)')
            .eq('dairy_id', session.dairyId).gte('paid_at', bounds.start).lt('paid_at', bounds.end)
            .order('paid_at', { ascending: true }).range(start, start + reportPageSize - 1);
          if (queryError) throw new Error('The payment ledger could not be loaded from the server.');
          const page = (data ?? []) as unknown as PaymentRow[];
          allRows.push(...page);
          if (page.length < reportPageSize) break;
        }
        const paymentRecords: PaymentReconciliationRecord[] = allRows.flatMap((row) => {
          const paidOn = dairyLocalDate(new Date(row.paid_at), session.dairyTimezone);
          if (paidOn < fromDate || paidOn > toDate || (customerId && row.customer_id !== customerId)) return [];
          const customer = customerById.get(row.customer_id);
          return [{
            paidOn,
            customerCode: row.customers?.customer_code ?? customer?.customer_code ?? '—',
            customerName: row.customers?.name ?? customer?.name ?? 'Customer',
            mode: row.mode,
            amount: String(row.amount),
            reversal: row.reverses_payment_id !== null,
          }];
        });
        setPaymentGroups(aggregatePaymentReconciliation(paymentRecords));
        setNotice('Payment totals are grouped by customer. Reversed entries are shown separately and subtracted from net receipts.');
      } else {
        type LoanRow = {
          id: string; customer_id: string; principal_amount: string; started_on: string;
          customers: { customer_code: string; name: string } | null;
        };
        type TransactionRow = { loan_id: string; kind: string; amount: string; created_at: string };
        const loans: LoanRow[] = [];
        for (let start = 0; ; start += reportPageSize) {
          const { data, error: queryError } = await supabase.from('loans')
            .select('id, customer_id, principal_amount, started_on, customers(customer_code, name)')
            .eq('dairy_id', session.dairyId).lte('started_on', toDate)
            .order('started_on', { ascending: true }).range(start, start + reportPageSize - 1);
          if (queryError) throw new Error('The loan accounts could not be loaded from the server.');
          const page = (data ?? []) as unknown as LoanRow[];
          loans.push(...page);
          if (page.length < reportPageSize) break;
        }
        const visibleLoans = loans.filter((loan) => !customerId || loan.customer_id === customerId);
        const reconciliationLoans: LoanReconciliationLoan[] = visibleLoans.map((loan) => {
          const customer = customerById.get(loan.customer_id);
          return {
            id: loan.id,
            customerCode: loan.customers?.customer_code ?? customer?.customer_code ?? '—',
            customerName: loan.customers?.name ?? customer?.name ?? 'Customer',
            principalAmount: String(loan.principal_amount),
            startedOn: loan.started_on,
          };
        });
        const transactions: LoanReconciliationTransaction[] = [];
        for (let start = 0; start < visibleLoans.length; start += 100) {
          const ids = visibleLoans.slice(start, start + 100).map((loan) => loan.id);
          for (let pageStart = 0; ; pageStart += reportPageSize) {
            const { data, error: queryError } = await supabase.from('loan_transactions')
              .select('loan_id, kind, amount, created_at')
              .eq('dairy_id', session.dairyId).in('loan_id', ids).lte('created_at', bounds.end)
              .order('created_at', { ascending: true }).range(pageStart, pageStart + reportPageSize - 1);
            if (queryError) throw new Error('The loan transaction ledger could not be loaded from the server.');
            const page = (data ?? []) as unknown as TransactionRow[];
            transactions.push(...page.map((row) => ({
              loanId: row.loan_id,
              transactionDate: dairyLocalDate(new Date(row.created_at), session.dairyTimezone),
              kind: row.kind,
              amount: String(row.amount),
            })));
            if (page.length < reportPageSize) break;
          }
        }
        setLoanGroups(aggregateLoanReconciliation(reconciliationLoans, transactions, fromDate, toDate));
        setNotice('Opening and closing balances use the full loan ledger through the selected dates. Repayments include collection recovery and manual payments.');
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'The reconciliation report could not be loaded.');
    } finally { setLoading(false); }
  }, [customerId, fromDate, kind, session.dairyId, session.dairyTimezone, toDate]);

  useEffect(() => { void load(); }, [load]);

  const paymentTotals = useMemo(() => ({
    entries: paymentGroups.reduce((total, group) => total + group.entries, 0),
    received: sumMoney(paymentGroups.map((group) => group.received)),
    reversed: sumMoney(paymentGroups.map((group) => group.reversed)),
    net: sumMoney(paymentGroups.map((group) => group.netReceived)),
  }), [paymentGroups]);
  const loanTotals = useMemo(() => ({
    loans: loanGroups.reduce((total, group) => total + group.loans, 0),
    activity: loanGroups.reduce((total, group) => total + group.activityCount, 0),
    opening: sumMoney(loanGroups.map((group) => group.openingBalance)),
    issued: sumMoney(loanGroups.map((group) => group.issued)),
    repayments: sumMoney(loanGroups.map((group) => group.repayments)),
    adjustments: sumMoney(loanGroups.map((group) => group.adjustments)),
    closing: sumMoney(loanGroups.map((group) => group.closingBalance)),
  }), [loanGroups]);
  const rowsExist = kind === 'payments' ? paymentGroups.length > 0 : loanGroups.length > 0;

  const exportCsv = () => {
    const values = kind === 'payments' ? [
      ['Customer', 'Entries', 'Payment mix (net INR)', 'Received (INR)', 'Reversed (INR)', 'Net receipts (INR)'],
      ...paymentGroups.map((group) => [group.label, String(group.entries), group.modeBreakdown.map((item) => `${item.mode} ${item.netReceived}`).join(' | '), group.received, group.reversed, group.netReceived]),
      ['TOTAL', String(paymentTotals.entries), '', paymentTotals.received, paymentTotals.reversed, paymentTotals.net],
    ] : [
      ['Customer', 'Loans', 'Period activity', 'Opening balance (INR)', 'Issued (INR)', 'Repayments (INR)', 'Adjustments (INR)', 'Closing balance (INR)'],
      ...loanGroups.map((group) => [group.label, String(group.loans), String(group.activityCount), group.openingBalance, group.issued, group.repayments, group.adjustments, group.closingBalance]),
      ['TOTAL', String(loanTotals.loans), String(loanTotals.activity), loanTotals.opening, loanTotals.issued, loanTotals.repayments, loanTotals.adjustments, loanTotals.closing],
    ];
    downloadReportCsv(values, `dairyflow-${kind}-reconciliation-${fromDate}-${toDate}.csv`);
  };

  return (
    <section className="module-page report-page">
      <div className="collection-page-heading"><div><div className="eyebrow">ANALYTICS & EXPORTS</div><h1>Reports</h1><p>Reconcile server recorded customer payments and loan ledger movements.</p></div><button className="refresh-button" onClick={() => void load()} disabled={loading}><RefreshCw size={14} className={loading ? 'spin' : ''} /> Refresh</button></div>
      <ReportKindTabs selected={kind} onSelect={onKindChange} />
      {error && <div className="inline-error" role="alert"><AlertCircle size={15} />{error}</div>}
      {notice && <div className="module-info"><span className="online-dot" />{notice}</div>}
      <section className="panel report-controls"><div className="report-filter-row report-financial-filters">
        <label className="field-label">From<input type="date" value={fromDate} max={toDate} onChange={(event) => setFromDate(event.target.value)} /></label>
        <label className="field-label">To<input type="date" value={toDate} min={fromDate} onChange={(event) => setToDate(event.target.value)} /></label>
        <label className="field-label">Customer<select value={customerId} onChange={(event) => setCustomerId(event.target.value)}><option value="">All customers</option>{customers.map((customer) => <option value={customer.id} key={customer.id}>{customer.customer_code} · {customer.name}</option>)}</select></label>
        <button className="primary-button" onClick={() => void load()} disabled={loading}><Search size={14} /> Run report</button>
      </div></section>
      {kind === 'payments' ? <>
        <section className="report-summary-grid" aria-label="Payment reconciliation totals">
          <ReportMetric label="Payment entries" value={String(paymentTotals.entries)} />
          <ReportMetric label="Received" value={formatInr(paymentTotals.received)} />
          <ReportMetric label="Reversed" value={formatInr(paymentTotals.reversed)} />
          <ReportMetric label="Net receipts" value={formatInr(paymentTotals.net)} />
        </section>
        <section className="panel module-panel report-results"><div className="panel-heading"><div><h2>Payments by customer</h2><p>{paymentTotals.entries} ledger entry(s) · {dateRangeLabel(fromDate, toDate)}</p></div><ReportExportActions disabled={!rowsExist} onExport={exportCsv} /></div>
          {loading ? <ReportLoading label="Loading payment ledger…" /> : paymentGroups.length ? <div className="module-table-wrap"><table className="module-table report-table payment-reconciliation-table"><thead><tr><th>Customer</th><th>Entries</th><th>Payment mix</th><th>Received</th><th>Reversed</th><th>Net receipts</th></tr></thead><tbody>{paymentGroups.map((group) => <tr key={group.key}><td className="customer-code-cell">{group.label}</td><td>{group.entries}</td><td><span className="report-breakdown">{group.modeBreakdown.map((item) => `${item.mode} ${item.entries} · ${formatInr(item.netReceived)}`).join(' / ')}</span></td><td>{formatInr(group.received)}</td><td>{formatInr(group.reversed)}</td><td className="amount-cell">{formatInr(group.netReceived)}</td></tr>)}<tr className="report-total-row"><td>Total</td><td>{paymentTotals.entries}</td><td>—</td><td>{formatInr(paymentTotals.received)}</td><td>{formatInr(paymentTotals.reversed)}</td><td>{formatInr(paymentTotals.net)}</td></tr></tbody></table></div> : <ReportEmpty label="No payments in this date range" />}
        </section>
      </> : <>
        <section className="report-summary-grid" aria-label="Loan reconciliation totals">
          <ReportMetric label="Loan accounts" value={String(loanTotals.loans)} />
          <ReportMetric label="Opening balance" value={formatInr(loanTotals.opening)} />
          <ReportMetric label="Issued in period" value={formatInr(loanTotals.issued)} />
          <ReportMetric label="Repayments" value={formatInr(loanTotals.repayments)} />
          <ReportMetric label="Closing balance" value={formatInr(loanTotals.closing)} />
        </section>
        <section className="panel module-panel report-results"><div className="panel-heading"><div><h2>Loan balance reconciliation by customer</h2><p>{loanTotals.activity} period movement(s) · adjustments {formatInr(loanTotals.adjustments)} · {dateRangeLabel(fromDate, toDate)}</p></div><ReportExportActions disabled={!rowsExist} onExport={exportCsv} /></div>
          {loading ? <ReportLoading label="Loading full loan ledger…" /> : loanGroups.length ? <div className="module-table-wrap"><table className="module-table report-table loan-reconciliation-table"><thead><tr><th>Customer</th><th>Loans</th><th>Activity</th><th>Opening balance</th><th>Issued</th><th>Repayments</th><th>Adjustments</th><th>Closing balance</th></tr></thead><tbody>{loanGroups.map((group) => <tr key={group.key}><td className="customer-code-cell">{group.label}</td><td>{group.loans}</td><td>{group.activityCount}</td><td>{formatInr(group.openingBalance)}</td><td>{formatInr(group.issued)}</td><td>{formatInr(group.repayments)}</td><td>{formatInr(group.adjustments)}</td><td className="amount-cell">{formatInr(group.closingBalance)}</td></tr>)}<tr className="report-total-row"><td>Total</td><td>{loanTotals.loans}</td><td>{loanTotals.activity}</td><td>{formatInr(loanTotals.opening)}</td><td>{formatInr(loanTotals.issued)}</td><td>{formatInr(loanTotals.repayments)}</td><td>{formatInr(loanTotals.adjustments)}</td><td>{formatInr(loanTotals.closing)}</td></tr></tbody></table></div> : <ReportEmpty label="No loan accounts in this date range" />}
        </section>
      </>}
    </section>
  );
}

const reportPageSize = 500;

function reportQueryBounds(fromDate: string, toDate: string): { start: string; end: string } {
  const start = new Date(`${fromDate}T00:00:00.000Z`);
  start.setUTCDate(start.getUTCDate() - 1);
  const end = new Date(`${toDate}T00:00:00.000Z`);
  end.setUTCDate(end.getUTCDate() + 2);
  return { start: start.toISOString(), end: end.toISOString() };
}

function dateRangeLabel(fromDate: string, toDate: string): string {
  return `${fromDate.split('-').reverse().join('/')} – ${toDate.split('-').reverse().join('/')}`;
}

function ReportKindTabs({ selected, onSelect }: {
  selected: 'collections' | 'payments' | 'loans';
  onSelect: (value: 'collections' | 'payments' | 'loans') => void;
}) {
  const options = [['collections', 'Collections'], ['payments', 'Payments'], ['loans', 'Loans']] as const;
  return <div className="report-kind-tabs" role="tablist" aria-label="Report category">{options.map(([value, label]) => <button key={value} type="button" role="tab" aria-selected={selected === value} className={selected === value ? 'report-kind-tab selected' : 'report-kind-tab'} onClick={() => onSelect(value)}>{label}</button>)}</div>;
}

function ReportExportActions({ disabled, onExport }: { disabled: boolean; onExport: () => void }) {
  return <div className="report-actions"><button className="refresh-button" disabled={disabled} onClick={() => window.print()}><Printer size={14} /> Print / PDF</button><button className="refresh-button" disabled={disabled} onClick={onExport}><Download size={14} /> Export CSV</button></div>;
}

function ReportLoading({ label }: { label: string }) {
  return <div className="collection-loading"><LoaderCircle className="spin" size={19} /> {label}</div>;
}

function ReportEmpty({ label }: { label: string }) {
  return <div className="empty-state"><span className="empty-icon"><Search size={19} /></span><strong>{label}</strong><p>Choose another date range or clear the customer filter.</p></div>;
}

function downloadReportCsv(values: readonly (readonly string[])[], filename: string): void {
  const csv = values.map((row) => row.map((value, index) => csvCell(value, index === 0)).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url; link.download = filename;
  document.body.appendChild(link); link.click(); link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function ReportMetric({ label, value }: { label: string; value: string }) {
  return <article className="report-metric"><span>{label}</span><strong>{value}</strong></article>;
}

function csvCell(value: string, untrustedText = false): string {
  const safeValue = untrustedText && /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return `"${safeValue.replaceAll('"', '""')}"`;
}
