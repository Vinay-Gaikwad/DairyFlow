import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  Download,
  FileText,
  LoaderCircle,
  Printer,
  RefreshCw,
  Search,
  WalletCards,
  X,
} from 'lucide-react';
import { calculateSettlementBalance, calculateSettlementPayments, sumMoney } from '@dairyflow/domain';
import {
  billingPeriodForDate,
  dairyLocalDate,
  formatDairyDateTime,
  formatInr,
} from '@dairyflow/utils';
import { settlementPaymentSchema } from '@dairyflow/validation';
import type { DairySession } from '@dairyflow/shared';
import type { LocalCustomerSearchResult } from '@dairyflow/database';
import { renderSettlementStatementHtml, type SettlementStatementModel } from '@dairyflow/printing';
import { supabase } from './supabase.js';

interface BillRow {
  id: string;
  customer_id: string;
  period_id: string;
  bill_number: string;
  state: 'DRAFT' | 'FINALIZED' | 'VOIDED';
  total_liters: string;
  gross_amount: string;
  bonus: string;
  reductions: string;
  loan_recovery: string;
  other_adjustment: string;
  net_payable: string;
  previous_balance: string;
  billing_periods: { starts_on: string; ends_on: string } | null;
  customers: {
    customer_code: string;
    name: string;
    address: string | null;
    mobile: string | null;
  } | null;
}

interface BillPayment {
  bill_id: string;
  amount: string;
  reverses_payment_id: string | null;
}
interface CollectionSnapshot {
  collection_date: string;
  collection_time: string;
  shift: string;
  milk_type: string;
  quantity_liters: string;
  fat: string;
  snf: string | null;
  clr: string | null;
  rate: string;
  gross_amount: string;
  bonus: string;
  reduction: string;
  loan_recovery: string;
  net_amount: string;
  note?: string | null;
}

function displayDate(value: string): string {
  return value.split('-').reverse().join('/');
}

export function SettlementsPage({ session }: { session: DairySession }) {
  const [initialPeriod] = useState(() => billingPeriodForDate(dairyLocalDate(new Date(), session.dairyTimezone)));
  const [customStartsOn, setCustomStartsOn] = useState(initialPeriod.startsOn);
  const [customEndsOn, setCustomEndsOn] = useState(initialPeriod.endsOn);
  const [bills, setBills] = useState<readonly BillRow[]>([]);
  const [customers, setCustomers] = useState<readonly LocalCustomerSearchResult[]>([]);
  const [customerCodeInput, setCustomerCodeInput] = useState('');
  const [billSearch, setBillSearch] = useState('');
  const [billSearchBy, setBillSearchBy] = useState<'customer' | 'date'>('customer');
  const [billSearchDate, setBillSearchDate] = useState(() => dairyLocalDate(new Date(), session.dairyTimezone));
  const [payments, setPayments] = useState<readonly BillPayment[]>([]);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [paymentBill, setPaymentBill] = useState<BillRow | null>(null);
  const [paymentAmount, setPaymentAmount] = useState('');
  const [paymentMode, setPaymentMode] = useState<
    'CASH' | 'UPI' | 'BANK_TRANSFER' | 'CHEQUE' | 'OTHER'
  >('CASH');
  const [paymentReference, setPaymentReference] = useState('');
  const [statement, setStatement] = useState<SettlementStatementModel | null>(null);
  const range = useMemo(() => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(customStartsOn) || !/^\d{4}-\d{2}-\d{2}$/.test(customEndsOn)) return null;
    const start = new Date(`${customStartsOn}T12:00:00Z`);
    const end = new Date(`${customEndsOn}T12:00:00Z`);
    const days = (end.getTime() - start.getTime()) / 86_400_000 + 1;
    if (!Number.isInteger(days) || days < 1 || days > 10 || start.toISOString().slice(0, 10) !== customStartsOn || end.toISOString().slice(0, 10) !== customEndsOn) return null;
    return { startsOn: customStartsOn, endsOn: customEndsOn };
  }, [customEndsOn, customStartsOn]);
  const canManage = session.role === 'OWNER' || session.role === 'MANAGER';
  const selectedCustomer = customers.find((customer) => customer.customer_code === customerCodeInput.trim());

  useEffect(() => {
    const readCustomers = () => { void window.dairyFlow.local.listCustomers().then(setCustomers).catch(() => setCustomers([])); };
    readCustomers();
    window.addEventListener('dairyflow:reference-data-refreshed', readCustomers);
    return () => window.removeEventListener('dairyflow:reference-data-refreshed', readCustomers);
  }, []);

  const load = useCallback(async () => {
    if (!supabase || !navigator.onLine) {
      setLoading(false);
      setBills([]);
      setPayments([]);
      if (!navigator.onLine) setError('Bills and payments are unavailable offline.');
      return;
    }
    setLoading(true);
    setError('');
    try {
      let customerId: string | null = null;
      let periodIds: string[] | null = null;
      if (billSearchBy === 'customer' && billSearch.trim()) {
        customerId = customers.find((customer) => customer.customer_code === billSearch.trim())?.id ?? null;
        if (!customerId) {
          setBills([]); setPayments([]); return;
        }
      } else {
        if (billSearchBy === 'customer' && !range) {
          setBills([]); setPayments([]); setError('Choose a valid period of up to 10 calendar days.'); return;
        }
        const periodQuery = supabase.from('billing_periods').select('id').eq('dairy_id', session.dairyId);
        const { data: periods, error: periodError } = billSearchBy === 'date'
          ? await periodQuery.lte('starts_on', billSearchDate).gte('ends_on', billSearchDate)
          : await periodQuery.eq('starts_on', range!.startsOn).eq('ends_on', range!.endsOn);
        if (periodError) throw new Error('Unable to search the billing periods.');
        periodIds = (periods ?? []).map((period) => period.id);
        if (!periodIds.length) {
          setBills([]); setPayments([]); return;
        }
      }
      const rows: BillRow[] = [];
      for (let from = 0; ; from += 500) {
        let billQuery = supabase
          .from('settlement_bills')
          .select('id, customer_id, period_id, bill_number, state, total_liters, gross_amount, bonus, reductions, loan_recovery, other_adjustment, net_payable, previous_balance, customers(customer_code, name, address, mobile), billing_periods(starts_on, ends_on)')
          .eq('dairy_id', session.dairyId).neq('state', 'VOIDED');
        billQuery = customerId ? billQuery.eq('customer_id', customerId) : billQuery.in('period_id', periodIds!);
        const { data, error: billError } = await billQuery.order('bill_number').range(from, from + 499);
        if (billError) throw new Error('Unable to load settlement bills.');
        const page = (data ?? []) as unknown as BillRow[];
        rows.push(...page);
        if (page.length < 500) break;
      }
      setBills(rows);
      if (!rows.length) {
        setPayments([]);
        return;
      }
      const paymentRows: BillPayment[] = [];
      for (let offset = 0; offset < rows.length; offset += 100) {
        const { data, error: paymentError } = await supabase
          .from('payments').select('bill_id, amount, reverses_payment_id')
          .eq('dairy_id', session.dairyId).in('bill_id', rows.slice(offset, offset + 100).map((row) => row.id));
        if (paymentError) throw new Error('Unable to load settlement payments.');
        paymentRows.push(...(data ?? []).map((payment) => ({
          bill_id: payment.bill_id, amount: String(payment.amount), reverses_payment_id: payment.reverses_payment_id,
        })));
      }
      setPayments(paymentRows);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to load this settlement period.');
    } finally {
      setLoading(false);
    }
  }, [billSearch, billSearchBy, billSearchDate, customers, range, session.dairyId]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const refresh = () => { void load(); };
    window.addEventListener('dairyflow:data-changed', refresh);
    return () => window.removeEventListener('dairyflow:data-changed', refresh);
  }, [load]);

  const paidFor = (billId: string) =>
    calculateSettlementPayments(
      payments
        .filter((payment) => payment.bill_id === billId)
        .map((payment) => ({
          amount: payment.amount,
          reversal: payment.reverses_payment_id !== null,
        })),
    );
  const dueFor = (bill: BillRow) =>
    calculateSettlementBalance({
      netPayable: bill.net_payable,
      previousBalance: bill.previous_balance,
      paymentsReceived: paidFor(bill.id),
    });

  const visibleBills = bills;

  const generate = async () => {
    if (!supabase || !range) return;
    if (!selectedCustomer) { setError('Select a customer by customer number before generating the bill.'); return; }
    setBusy(true);
    setError('');
    setSuccess('');
    try {
      const { data, error: rpcError } = await supabase.rpc('generate_customer_settlement_bill', {
        p_dairy_id: session.dairyId,
        p_customer_id: selectedCustomer.id,
        p_starts_on: range.startsOn,
        p_ends_on: range.endsOn,
      });
      if (rpcError) throw new Error(rpcError.message || 'Bills could not be generated.');
      setSuccess(
        Number(data ?? 0) ? `Draft bill generated for ${selectedCustomer.customer_code} · ${selectedCustomer.name}.` : 'No collection entries were found for this customer and period, or this bill is already finalized.',
      );
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Bills could not be generated.');
    } finally {
      setBusy(false);
    }
  };

  const markPaid = async (bill: BillRow) => {
    if (!supabase || !navigator.onLine) return;
    const amount = dueFor(bill);
    if (bill.state !== 'FINALIZED' || amount === '0.00') return;
    if (!window.confirm(`Record cash payment of ${formatInr(amount)} for ${bill.customers?.customer_code ?? ''} · ${bill.customers?.name ?? ''}?`)) return;
    setBusy(true); setError(''); setSuccess('');
    try {
      const { error: rpcError } = await supabase.rpc('record_settlement_payment', {
        p_payment_id: crypto.randomUUID(), p_dairy_id: session.dairyId, p_bill_id: bill.id,
        p_customer_id: bill.customer_id, p_idempotency_key: crypto.randomUUID(), p_amount: amount,
        p_mode: 'CASH', p_reference: null, p_paid_at: new Date().toISOString(),
      });
      if (rpcError) throw new Error('The bill could not be marked paid. Refresh and check its remaining balance.');
      setSuccess(`${bill.bill_number} marked paid in cash.`);
      await load();
      window.dispatchEvent(new Event('dairyflow:data-changed'));
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Payment could not be recorded.'); }
    finally { setBusy(false); }
  };

  const finalize = async (bill: BillRow) => {
    if (!supabase) return;
    setBusy(true);
    setError('');
    setSuccess('');
    try {
      const { error: rpcError } = await supabase.rpc('finalize_settlement_bill', {
        p_dairy_id: session.dairyId,
        p_bill_id: bill.id,
      });
      if (rpcError) throw new Error(rpcError.message || 'This bill could not be finalized.');
      setSuccess(`${bill.bill_number} is now final and cannot be regenerated.`);
      await load();
      window.dispatchEvent(new Event('dairyflow:data-changed'));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'This bill could not be finalized.');
    } finally {
      setBusy(false);
    }
  };

  const openPayment = (bill: BillRow) => {
    setPaymentBill(bill);
    setPaymentAmount(dueFor(bill));
    setPaymentMode('CASH');
    setPaymentReference('');
    setError('');
  };

  const recordPayment = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!supabase || !paymentBill) return;
    const parsed = settlementPaymentSchema.safeParse({
      amount: paymentAmount.trim(),
      mode: paymentMode,
      reference: paymentReference,
    });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Check the payment amount.');
      return;
    }
    setBusy(true);
    setError('');
    setSuccess('');
    try {
      const { error: rpcError } = await supabase.rpc('record_settlement_payment', {
        p_payment_id: crypto.randomUUID(),
        p_dairy_id: session.dairyId,
        p_bill_id: paymentBill.id,
        p_customer_id: paymentBill.customer_id,
        p_idempotency_key: crypto.randomUUID(),
        p_amount: parsed.data.amount,
        p_mode: parsed.data.mode,
        p_reference: parsed.data.reference || null,
        p_paid_at: new Date().toISOString(),
      });
      if (rpcError) throw new Error(rpcError.message || 'Payment could not be recorded.');
      setSuccess(`Payment recorded for ${paymentBill.customers?.name ?? 'this customer'}.`);
      setPaymentBill(null);
      await load();
      window.dispatchEvent(new Event('dairyflow:data-changed'));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Payment could not be recorded.');
    } finally {
      setBusy(false);
    }
  };

  const makeStatement = async (bill: BillRow): Promise<SettlementStatementModel> => {
    if (!supabase || !bill.billing_periods)
      throw new Error('Connect to the dairy backend to print this statement.');
    const { data, error: itemError } = await supabase
      .from('settlement_bill_items')
      .select('snapshot')
      .eq('dairy_id', session.dairyId)
      .eq('bill_id', bill.id)
      .order('collection_id');
    if (itemError) throw new Error('Unable to load the bill’s collection details.');
    const snapshots = (data ?? [])
      .map((item) => item.snapshot as unknown as CollectionSnapshot)
      .sort((left, right) =>
        `${left.collection_date} ${left.collection_time}`.localeCompare(
          `${right.collection_date} ${right.collection_time}`,
        ),
      );
    const lines = snapshots.map((row) => {
      return {
        date: displayDate(row.collection_date),
        shift: row.shift === 'MORNING' ? 'Morning' : 'Evening',
        milkType: row.milk_type,
        quantityLiters: String(row.quantity_liters),
        fat: String(row.fat),
        snf: row.snf === null ? null : String(row.snf),
        clr: row.clr === null ? null : String(row.clr),
        rate: String(row.rate),
        grossAmount: String(row.gross_amount),
        reduction: sumMoney([row.reduction, row.loan_recovery]),
        bonus: String(row.bonus),
        note: row.note ?? null,
        netAmount: String(row.net_amount),
      };
    });
    const paymentsReceived = paidFor(bill.id);
    return {
      dairyName: session.dairyName,
      dairyCode: session.dairyCode,
      billNumber: bill.bill_number,
      customerCode: bill.customers?.customer_code ?? '',
      customerName: bill.customers?.name ?? '',
      customerAddress: bill.customers?.address ?? null,
      customerMobile: bill.customers?.mobile ?? null,
      startsOn: displayDate(bill.billing_periods.starts_on),
      endsOn: displayDate(bill.billing_periods.ends_on),
      generatedAt: formatDairyDateTime(new Date(), session.dairyTimezone),
      totalLiters: String(bill.total_liters),
      grossAmount: String(bill.gross_amount),
      bonus: String(bill.bonus),
      reductions: sumMoney([bill.reductions, bill.loan_recovery]),
      loanRecovery: '0.00',
      otherAdjustment: String(bill.other_adjustment),
      netPayable: String(bill.net_payable),
      previousBalance: String(bill.previous_balance),
      paymentsReceived,
      balanceDue: dueFor(bill),
      lines,
      footerMessage: session.dairyFooterMessage || 'Thank you for your continued support.',
    };
  };

  const print = async (bill: BillRow) => {
    setBusy(true);
    setError('');
    try {
      const model = await makeStatement(bill);
      setStatement(model);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Statement could not be prepared.');
    } finally {
      setBusy(false);
    }
  };

  const printStatement = async () => {
    if (!statement) return;
    const liveStatement = {
      ...statement,
      generatedAt: formatDairyDateTime(new Date(), session.dairyTimezone),
    };
    setStatement(liveStatement);
    const success = await window.dairyFlow.printSettlement(liveStatement).catch(() => false);
    setSuccess(
      success
        ? 'The bill print job was sent.'
        : 'The print job was cancelled or could not be completed.',
    );
  };

  const exportStatement = async () => {
    if (!statement) return;
    const liveStatement = {
      ...statement,
      generatedAt: formatDairyDateTime(new Date(), session.dairyTimezone),
    };
    setStatement(liveStatement);
    const result = await window.dairyFlow
      .exportSettlementPdf(liveStatement)
      .catch(() => 'FAILED' as const);
    setSuccess(
      result === 'SAVED'
        ? 'Marathi bill PDF saved.'
        : result === 'CANCELLED'
          ? 'PDF save cancelled.'
          : 'The bill PDF could not be saved.',
    );
  };

  const printBillNow = async (bill: BillRow) => {
    setBusy(true); setError(''); setSuccess('');
    try {
      const model = await makeStatement(bill);
      const sent = await window.dairyFlow.printSettlement({ ...model, generatedAt: formatDairyDateTime(new Date(), session.dairyTimezone) }).catch(() => false);
      setSuccess(sent ? `${bill.bill_number} sent to the printer.` : 'Print was cancelled or could not be completed.');
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'The bill could not be printed.'); }
    finally { setBusy(false); }
  };

  const downloadBillPdf = async (bill: BillRow) => {
    setBusy(true); setError(''); setSuccess('');
    try {
      const model = await makeStatement(bill);
      const result = await window.dairyFlow.exportSettlementPdf({ ...model, generatedAt: formatDairyDateTime(new Date(), session.dairyTimezone) }).catch(() => 'FAILED' as const);
      setSuccess(result === 'SAVED' ? `${bill.bill_number} Marathi PDF saved.` : result === 'CANCELLED' ? 'PDF save cancelled.' : 'The bill PDF could not be saved.');
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'The bill PDF could not be created.'); }
    finally { setBusy(false); }
  };

  const paidTotal = useMemo(
    () =>
      calculateSettlementPayments(
        payments.map((payment) => ({
          amount: payment.amount,
          reversal: payment.reverses_payment_id !== null,
        })),
      ),
    [payments],
  );
  return (
    <section className="module-page">
      <div className="collection-page-heading">
        <div>
          <div className="eyebrow">SETTLEMENTS</div>
          <h1>Payments & bills</h1>
          <p>Select the customer number and a date range of up to 10 days, then generate that customer’s statement.</p>
        </div>
        <span className={`save-state ${navigator.onLine ? 'network-on' : 'network-off'}`}>
          <span />
          {navigator.onLine ? 'Server connected' : 'Offline · view unavailable'}
        </span>
      </div>
      {!navigator.onLine && (
        <div className="module-info">
          <span className="offline-dot" /> Bills and payments need a server connection. Offline
          collection data remains available in Records.
        </div>
      )}
      {success && (
        <div className="success-banner">
          <span>
            <Check size={15} />
          </span>
          {success}
          <button onClick={() => setSuccess('')} aria-label="Dismiss">
            <X size={15} />
          </button>
        </div>
      )}
      {error && (
        <div className="inline-error" role="alert">
          <AlertCircle size={15} />
          {error}
        </div>
      )}
      <section className="panel module-panel settlement-period-panel">
        <div className="panel-heading">
          <div>
            <h2>
              <WalletCards size={16} /> Settlement period
            </h2>
            <p>
              {range
                ? `${displayDate(range.startsOn)} to ${displayDate(range.endsOn)} · ${bills.length} bill(s) · ${formatInr(paidTotal)} received`
                : 'Choose a valid period of up to 10 calendar days.'}
            </p>
          </div>
          <div className="settlement-period-controls">
            <label className="field-label">Customer number
              <input list="settlement-customers" inputMode="numeric" value={customerCodeInput} onChange={(event) => setCustomerCodeInput(event.target.value)} placeholder="Search customer code" />
              <datalist id="settlement-customers">{customers.filter((customer) => customer.active === 1).map((customer) => <option key={customer.id} value={customer.customer_code}>{customer.name}</option>)}</datalist>
            </label>
            <label className="field-label">From
              <input type="date" value={customStartsOn} max={customEndsOn} onChange={(event) => { const date = event.target.value; setCustomStartsOn(date); if (date > customEndsOn) setCustomEndsOn(date); }} />
            </label>
            <label className="field-label">To
              <input type="date" value={customEndsOn} min={customStartsOn} onChange={(event) => { const date = event.target.value; setCustomEndsOn(date); if (date < customStartsOn) setCustomStartsOn(date); }} />
            </label>
            <button className="refresh-button" onClick={() => void load()} disabled={loading}>
              <RefreshCw size={14} className={loading ? 'spin' : ''} /> Refresh
            </button>
            {canManage && (
              <button
                className="primary-button"
                onClick={() => void generate()}
                disabled={busy || !range || !selectedCustomer || !navigator.onLine}
              >
                {busy ? <LoaderCircle className="spin" size={15} /> : <FileText size={15} />}{' '}
                Generate bill
              </button>
            )}
          </div>
        </div>
        <div className="settlement-bill-search">
          <label className="field-label">Search by
            <select value={billSearchBy} onChange={(event) => setBillSearchBy(event.target.value as 'customer' | 'date')}>
              <option value="customer">Customer number</option>
              <option value="date">Date</option>
            </select>
          </label>
          {billSearchBy === 'customer' ? (
            <label className="module-search"><Search size={15} /><input inputMode="numeric" value={billSearch} onChange={(event) => setBillSearch(event.target.value)} placeholder="Customer number" aria-label="Search generated bills by customer number" /></label>
          ) : (
            <label className="field-label">Billing date
              <input type="date" value={billSearchDate} onChange={(event) => {
                const date = event.target.value;
                if (!date) return;
                setBillSearchDate(date);
              }} />
            </label>
          )}
        </div>
        {loading ? (
          <div className="collection-loading">
            <LoaderCircle className="spin" size={18} /> Loading bills…
          </div>
        ) : bills.length ? (
          <div className="module-table-wrap">
            {!visibleBills.length ? <div className="empty-state"><strong>No matching bills</strong><p>Check the customer number or select another bill period.</p></div> :
            <table className="module-table settlement-table">
              <thead>
                <tr>
                  <th>Bill</th>
                  <th>Customer</th>
                  <th>Period payable</th>
                  <th>Previous balance</th>
                  <th>Paid</th>
                  <th>Balance due</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {visibleBills.map((bill) => (
                  <tr key={bill.id}>
                    <td className="customer-code-cell">{bill.bill_number}</td>
                    <td>
                      {bill.customers?.name ?? 'Customer'}
                      <small>{bill.customers?.customer_code ?? bill.customer_id}</small>
                    </td>
                    <td>
                      {formatInr(String(bill.net_payable))}
                      <small>{bill.total_liters} L</small>
                    </td>
                    <td>{formatInr(String(bill.previous_balance))}</td>
                    <td>{formatInr(paidFor(bill.id))}</td>
                    <td className="amount-cell">{formatInr(dueFor(bill))}</td>
                    <td>
                      <span
                        className={`status-pill ${bill.state === 'FINALIZED' && dueFor(bill) === '0.00' ? 'good' : bill.state === 'DRAFT' ? 'pending' : bill.state === 'VOIDED' ? 'bad' : 'good'}`}
                      >
                        {bill.state === 'FINALIZED' && dueFor(bill) === '0.00' ? 'PAID' : bill.state}
                      </span>
                    </td>
                    <td>
                      <div className="settlement-actions">
                        <button className="secondary-button settlement-action-text" disabled={busy} onClick={() => void print(bill)}>Preview</button>
                        <button className="secondary-button settlement-action-text" disabled={busy} onClick={() => void downloadBillPdf(bill)}>Download PDF</button>
                        <button className="secondary-button settlement-action-text" disabled={busy} onClick={() => void printBillNow(bill)}>Print</button>
                        {canManage && bill.state === 'DRAFT' && (
                          <button className="secondary-button settlement-action-text" disabled={busy} onClick={() => void finalize(bill)}>Finalize</button>
                        )}
                        {canManage && bill.state === 'FINALIZED' && dueFor(bill) !== '0.00' && (
                          <><button className="secondary-button settlement-action-text" disabled={busy} onClick={() => void markPaid(bill)}>Mark paid</button><button className="secondary-button settlement-action-text" disabled={busy} onClick={() => openPayment(bill)}>Record payment</button></>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>}
          </div>
        ) : (
          <div className="empty-state">
            <span className="empty-icon">
              <WalletCards size={21} />
            </span>
            <strong>{billSearch.trim() ? 'No matching bills' : 'No bills for this period'}</strong>
            <p>
              {canManage
                ? 'Generate draft statements from the dairy’s saved collections.'
                : 'Bills will appear here after an owner or manager generates them.'}
            </p>
          </div>
        )}
      </section>

      {paymentBill && (
        <div
          className="module-dialog-scrim"
          role="dialog"
          aria-modal="true"
          aria-label="Record customer payment"
        >
          <form
            className="module-dialog payment-dialog"
            onSubmit={(event) => void recordPayment(event)}
          >
            <div className="module-dialog-heading">
              <div>
                <h2>Record payment</h2>
                <p>
                  {paymentBill.customers?.name} · {paymentBill.bill_number} · due{' '}
                  {formatInr(dueFor(paymentBill))}
                </p>
              </div>
              <button
                type="button"
                className="icon-button"
                onClick={() => setPaymentBill(null)}
                aria-label="Close"
              >
                <X size={17} />
              </button>
            </div>
            <label className="field-label">
              Amount
              <input
                inputMode="decimal"
                value={paymentAmount}
                onChange={(event) => setPaymentAmount(event.target.value)}
                required
              />
            </label>
            <label className="field-label">
              Payment mode
              <select
                value={paymentMode}
                onChange={(event) => setPaymentMode(event.target.value as typeof paymentMode)}
              >
                <option value="CASH">Cash</option>
                <option value="UPI">UPI</option>
                <option value="BANK_TRANSFER">Bank transfer</option>
                <option value="CHEQUE">Cheque</option>
                <option value="OTHER">Other</option>
              </select>
            </label>
            <label className="field-label">
              Reference <small>Optional</small>
              <input
                maxLength={120}
                value={paymentReference}
                onChange={(event) => setPaymentReference(event.target.value)}
                placeholder="Transaction or cheque number"
              />
            </label>
            {error && (
              <div className="collection-message" role="alert">
                <AlertCircle size={15} />
                {error}
              </div>
            )}
            <div className="module-dialog-actions">
              <button
                type="button"
                className="secondary-button"
                onClick={() => setPaymentBill(null)}
              >
                Cancel
              </button>
              <button type="submit" className="primary-button" disabled={busy || !navigator.onLine}>
                {busy ? 'Saving…' : 'Record payment'}
              </button>
            </div>
          </form>
        </div>
      )}

      {statement && (
        <div
          className="receipt-dialog"
          role="dialog"
          aria-modal="true"
          aria-label="Settlement statement preview"
        >
          <div className="statement-dialog-card">
            <div className="receipt-dialog-head">
              <div>
                <h2>10-day bill preview · Marathi</h2>
                <p>
                  {statement.billNumber} · {statement.customerName}
                </p>
              </div>
              <button
                className="icon-button"
                onClick={() => setStatement(null)}
                aria-label="Close statement"
              >
                <X size={17} />
              </button>
            </div>
            <iframe
              title="Marathi 10-day bill preview"
              className="statement-preview"
              sandbox=""
              srcDoc={renderSettlementStatementHtml(statement)}
            />
            <div className="receipt-dialog-actions">
              <button className="secondary-button" onClick={() => setStatement(null)}>
                Close
              </button>
              <button className="secondary-button" onClick={() => void exportStatement()}>
                <Download size={15} /> Save PDF
              </button>
              <button className="primary-button" onClick={() => void printStatement()}>
                <Printer size={15} /> Print bill
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
