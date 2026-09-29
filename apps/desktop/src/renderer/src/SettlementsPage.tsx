import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertCircle, Check, Download, FileText, LoaderCircle, Printer, RefreshCw, WalletCards, X } from 'lucide-react';
import { calculateSettlementBalance, calculateSettlementPayments } from '@dairyflow/domain';
import { billingPeriodForDate, dairyLocalDate, formatInr } from '@dairyflow/utils';
import { settlementPaymentSchema } from '@dairyflow/validation';
import type { DairySession } from '@dairyflow/shared';
import { renderSettlementStatementHtml, type SettlementStatementModel } from '@dairyflow/printing';
import { supabase } from './supabase.js';

interface BillRow {
  id: string;
  customer_id: string;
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
  customers: { customer_code: string; name: string; address: string | null; mobile: string | null } | null;
}

interface BillPayment { bill_id: string; amount: string; reverses_payment_id: string | null }
interface CollectionSnapshot {
  collection_date: string; collection_time: string; shift: string; milk_type: string; quantity_liters: string;
  fat: string; snf: string | null; rate: string; gross_amount: string; net_amount: string;
}

function displayDate(value: string): string {
  return value.split('-').reverse().join('/');
}

export function SettlementsPage({ session }: { session: DairySession }) {
  const [selectedDate, setSelectedDate] = useState(() => dairyLocalDate(new Date(), session.dairyTimezone));
  const [customStartsOn, setCustomStartsOn] = useState(() => `${dairyLocalDate(new Date(), session.dairyTimezone).slice(0, 8)}01`);
  const [customEndsOn, setCustomEndsOn] = useState(() => dairyLocalDate(new Date(), session.dairyTimezone));
  const [bills, setBills] = useState<readonly BillRow[]>([]);
  const [payments, setPayments] = useState<readonly BillPayment[]>([]);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [paymentBill, setPaymentBill] = useState<BillRow | null>(null);
  const [paymentAmount, setPaymentAmount] = useState('');
  const [paymentMode, setPaymentMode] = useState<'CASH' | 'UPI' | 'BANK_TRANSFER' | 'CHEQUE' | 'OTHER'>('CASH');
  const [paymentReference, setPaymentReference] = useState('');
  const [statement, setStatement] = useState<SettlementStatementModel | null>(null);
  const [billingMode, setBillingMode] = useState<'TEN_DAY' | 'CUSTOM'>(session.billingMode ?? 'TEN_DAY');
  const customMode = billingMode === 'CUSTOM';
  const range = useMemo(() => {
    if (customMode) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(customStartsOn) || !/^\d{4}-\d{2}-\d{2}$/.test(customEndsOn) || customStartsOn > customEndsOn) return null;
      return { startsOn: customStartsOn, endsOn: customEndsOn };
    }
    try { return billingPeriodForDate(selectedDate); }
    catch { return null; }
  }, [customEndsOn, customMode, customStartsOn, selectedDate]);
  const canManage = session.role === 'OWNER' || session.role === 'MANAGER';

  useEffect(() => {
    let active = true;
    if (!supabase || !navigator.onLine) { setBillingMode(session.billingMode ?? 'TEN_DAY'); return () => { active = false; }; }
    void supabase.from('dairies').select('billing_mode').eq('id', session.dairyId).maybeSingle()
      .then(({ data }) => { if (active && data) setBillingMode(data.billing_mode === 'CUSTOM' ? 'CUSTOM' : 'TEN_DAY'); });
    return () => { active = false; };
  }, [session.billingMode, session.dairyId]);

  const load = useCallback(async () => {
    if (!supabase || !range || !navigator.onLine) {
      setLoading(false);
      setBills([]);
      setPayments([]);
      if (!navigator.onLine) setError('Bills and payments are unavailable offline.');
      return;
    }
    setLoading(true);
    setError('');
    try {
      const { data: period, error: periodError } = await supabase.from('billing_periods')
        .select('id').eq('dairy_id', session.dairyId).eq('starts_on', range.startsOn).eq('ends_on', range.endsOn).maybeSingle();
      if (periodError) throw new Error('Unable to load this billing period.');
      if (!period) { setBills([]); setPayments([]); return; }
      const { data, error: billError } = await supabase.from('settlement_bills')
        .select('id, customer_id, bill_number, state, total_liters, gross_amount, bonus, reductions, loan_recovery, other_adjustment, net_payable, previous_balance, customers(customer_code, name, address, mobile)')
        .eq('dairy_id', session.dairyId).eq('period_id', period.id).order('bill_number').range(0, 499);
      if (billError) throw new Error('Unable to load settlement bills.');
      const rows = (data ?? []) as unknown as BillRow[];
      setBills(rows);
      if (!rows.length) { setPayments([]); return; }
      const { data: paymentRows, error: paymentError } = await supabase.from('payments')
        .select('bill_id, amount, reverses_payment_id').eq('dairy_id', session.dairyId).in('bill_id', rows.map((row) => row.id));
      if (paymentError) throw new Error('Unable to load settlement payments.');
      setPayments((paymentRows ?? []).map((payment) => ({ bill_id: payment.bill_id, amount: String(payment.amount), reverses_payment_id: payment.reverses_payment_id })));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to load this settlement period.');
    } finally {
      setLoading(false);
    }
  }, [range, session.dairyId]);

  useEffect(() => { void load(); }, [load]);

  const paidFor = (billId: string) => calculateSettlementPayments(payments.filter((payment) => payment.bill_id === billId)
    .map((payment) => ({ amount: payment.amount, reversal: payment.reverses_payment_id !== null })));
  const dueFor = (bill: BillRow) => calculateSettlementBalance({ netPayable: bill.net_payable, previousBalance: bill.previous_balance, paymentsReceived: paidFor(bill.id) });

  const generate = async () => {
    if (!supabase || !range) return;
    setBusy(true); setError(''); setSuccess('');
    try {
      const { data, error: rpcError } = await supabase.rpc('generate_settlement_bills', {
        p_dairy_id: session.dairyId, p_starts_on: range.startsOn, p_ends_on: range.endsOn,
      });
      if (rpcError) throw new Error(rpcError.message || 'Bills could not be generated.');
      setSuccess(`${Number(data ?? 0)} draft bill(s) generated for ${displayDate(range.startsOn)}–${displayDate(range.endsOn)}.`);
      await load();
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Bills could not be generated.'); }
    finally { setBusy(false); }
  };

  const finalize = async (bill: BillRow) => {
    if (!supabase) return;
    setBusy(true); setError(''); setSuccess('');
    try {
      const { error: rpcError } = await supabase.rpc('finalize_settlement_bill', { p_dairy_id: session.dairyId, p_bill_id: bill.id });
      if (rpcError) throw new Error(rpcError.message || 'This bill could not be finalized.');
      setSuccess(`${bill.bill_number} is now final and cannot be regenerated.`);
      await load();
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'This bill could not be finalized.'); }
    finally { setBusy(false); }
  };

  const openPayment = (bill: BillRow) => {
    setPaymentBill(bill); setPaymentAmount(dueFor(bill)); setPaymentMode('CASH'); setPaymentReference(''); setError('');
  };

  const recordPayment = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!supabase || !paymentBill) return;
    const parsed = settlementPaymentSchema.safeParse({ amount: paymentAmount.trim(), mode: paymentMode, reference: paymentReference });
    if (!parsed.success) { setError(parsed.error.issues[0]?.message ?? 'Check the payment amount.'); return; }
    setBusy(true); setError(''); setSuccess('');
    try {
      const { error: rpcError } = await supabase.rpc('record_settlement_payment', {
        p_payment_id: crypto.randomUUID(), p_dairy_id: session.dairyId, p_bill_id: paymentBill.id,
        p_customer_id: paymentBill.customer_id, p_idempotency_key: crypto.randomUUID(),
        p_amount: parsed.data.amount, p_mode: parsed.data.mode, p_reference: parsed.data.reference || null,
        p_paid_at: new Date().toISOString(),
      });
      if (rpcError) throw new Error(rpcError.message || 'Payment could not be recorded.');
      setSuccess(`Payment recorded for ${paymentBill.customers?.name ?? 'this customer'}.`);
      setPaymentBill(null);
      await load();
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Payment could not be recorded.'); }
    finally { setBusy(false); }
  };

  const makeStatement = async (bill: BillRow): Promise<SettlementStatementModel> => {
    if (!supabase || !range) throw new Error('Connect to the dairy backend to print this statement.');
    const { data, error: itemError } = await supabase.from('settlement_bill_items')
      .select('snapshot').eq('dairy_id', session.dairyId).eq('bill_id', bill.id).order('collection_id');
    if (itemError) throw new Error('Unable to load the bill’s collection details.');
    const snapshots = (data ?? []).map((item) => item.snapshot as unknown as CollectionSnapshot)
      .sort((left, right) => `${left.collection_date} ${left.collection_time}`.localeCompare(`${right.collection_date} ${right.collection_time}`));
    const lines = snapshots.map((row) => {
      return {
        date: displayDate(row.collection_date), shift: row.shift === 'MORNING' ? 'Morning' : 'Evening',
        milkType: row.milk_type, quantityLiters: String(row.quantity_liters), fat: String(row.fat),
        snf: row.snf === null ? null : String(row.snf), rate: String(row.rate),
        grossAmount: String(row.gross_amount), netAmount: String(row.net_amount),
      };
    });
    const paymentsReceived = paidFor(bill.id);
    return {
      dairyName: session.dairyName, dairyCode: session.dairyCode, billNumber: bill.bill_number,
      customerCode: bill.customers?.customer_code ?? '', customerName: bill.customers?.name ?? '',
      customerAddress: bill.customers?.address ?? null, customerMobile: bill.customers?.mobile ?? null,
      startsOn: displayDate(range.startsOn), endsOn: displayDate(range.endsOn), totalLiters: String(bill.total_liters),
      grossAmount: String(bill.gross_amount), bonus: String(bill.bonus), reductions: String(bill.reductions),
      loanRecovery: String(bill.loan_recovery), otherAdjustment: String(bill.other_adjustment),
      netPayable: String(bill.net_payable), previousBalance: String(bill.previous_balance), paymentsReceived,
      balanceDue: dueFor(bill), lines, footerMessage: session.dairyFooterMessage || 'Thank you for your continued support.',
    };
  };

  const print = async (bill: BillRow) => {
    setBusy(true); setError('');
    try { const model = await makeStatement(bill); setStatement(model); }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Statement could not be prepared.'); }
    finally { setBusy(false); }
  };

  const printStatement = async () => {
    if (!statement) return;
    const success = await window.dairyFlow.printSettlement(statement).catch(() => false);
    setSuccess(success ? 'The A5 print job was sent.' : 'The print job was cancelled or could not be completed.');
  };

  const exportStatement = async () => {
    if (!statement) return;
    const result = await window.dairyFlow.exportSettlementPdf(statement).catch(() => 'FAILED' as const);
    setSuccess(result === 'SAVED' ? 'A5 settlement PDF saved.' : result === 'CANCELLED' ? 'PDF save cancelled.' : 'A5 settlement PDF could not be saved.');
  };

  const paidTotal = useMemo(() => calculateSettlementPayments(payments.map((payment) => ({
    amount: payment.amount, reversal: payment.reverses_payment_id !== null,
  }))), [payments]);
  return (
    <section className="module-page">
      <div className="collection-page-heading"><div><div className="eyebrow">SETTLEMENTS</div><h1>Payments & bills</h1><p>{customMode ? 'Choose an exact date range for this settlement.' : 'Generate statements for 1–10, 11–20, or 21–month-end periods.'}</p></div><span className={`save-state ${navigator.onLine ? 'network-on' : 'network-off'}`}><span />{navigator.onLine ? 'Server connected' : 'Offline · view unavailable'}</span></div>
      {!navigator.onLine && <div className="module-info"><span className="offline-dot" /> Bills and payments need a server connection. Offline collection data remains available in Records.</div>}
      {success && <div className="success-banner"><span><Check size={15} /></span>{success}<button onClick={() => setSuccess('')} aria-label="Dismiss"><X size={15} /></button></div>}
      {error && <div className="inline-error" role="alert"><AlertCircle size={15} />{error}</div>}
      <section className="panel module-panel settlement-period-panel"><div className="panel-heading"><div><h2><WalletCards size={16} /> Settlement period</h2><p>{range ? `${displayDate(range.startsOn)} to ${displayDate(range.endsOn)} · ${bills.length} bill(s) · ${formatInr(paidTotal)} received` : 'Enter a valid date range.'}</p></div><div className="settlement-period-controls">{customMode ? <><label className="field-label">From<input type="date" value={customStartsOn} max={customEndsOn} onChange={(event) => setCustomStartsOn(event.target.value)} /></label><label className="field-label">To<input type="date" value={customEndsOn} min={customStartsOn} onChange={(event) => setCustomEndsOn(event.target.value)} /></label></> : <label className="field-label">Choose a date<input type="date" value={selectedDate} onChange={(event) => setSelectedDate(event.target.value)} /></label>}<button className="refresh-button" onClick={() => void load()} disabled={loading}><RefreshCw size={14} className={loading ? 'spin' : ''} /> Refresh</button>{canManage && <button className="primary-button" onClick={() => void generate()} disabled={busy || !range || !navigator.onLine}>{busy ? <LoaderCircle className="spin" size={15} /> : <FileText size={15} />} Generate bills</button>}</div></div>
        {loading ? <div className="collection-loading"><LoaderCircle className="spin" size={18} /> Loading bills…</div> : bills.length ? <div className="module-table-wrap"><table className="module-table settlement-table"><thead><tr><th>Bill</th><th>Customer</th><th>Period payable</th><th>Previous balance</th><th>Paid</th><th>Balance due</th><th>Status</th><th>Actions</th></tr></thead><tbody>{bills.map((bill) => <tr key={bill.id}><td className="customer-code-cell">{bill.bill_number}</td><td>{bill.customers?.name ?? 'Customer'}<small>{bill.customers?.customer_code ?? bill.customer_id}</small></td><td>{formatInr(String(bill.net_payable))}<small>{bill.total_liters} L</small></td><td>{formatInr(String(bill.previous_balance))}</td><td>{formatInr(paidFor(bill.id))}</td><td className="amount-cell">{formatInr(dueFor(bill))}</td><td><span className={`status-pill ${bill.state === 'FINALIZED' ? 'good' : bill.state === 'DRAFT' ? 'pending' : 'bad'}`}>{bill.state}</span></td><td><div className="settlement-actions"><button className="table-action" title="Prepare A5 statement" aria-label="Prepare A5 statement" disabled={busy} onClick={() => void print(bill)}><FileText size={14} /></button>{canManage && bill.state === 'DRAFT' && <button className="table-action" title="Finalize bill" aria-label="Finalize bill" disabled={busy} onClick={() => void finalize(bill)}><Check size={14} /></button>}{canManage && bill.state === 'FINALIZED' && dueFor(bill) !== '0.00' && <button className="table-action" title="Record payment" aria-label="Record payment" onClick={() => openPayment(bill)}><WalletCards size={14} /></button>}</div></td></tr>)}</tbody></table></div> : <div className="empty-state"><span className="empty-icon"><WalletCards size={21} /></span><strong>No bills for this period</strong><p>{canManage ? 'Generate draft statements from the dairy’s saved collections.' : 'Bills will appear here after an owner or manager generates them.'}</p></div>}
      </section>

      {paymentBill && <div className="module-dialog-scrim" role="dialog" aria-modal="true" aria-label="Record customer payment"><form className="module-dialog payment-dialog" onSubmit={(event) => void recordPayment(event)}><div className="module-dialog-heading"><div><h2>Record payment</h2><p>{paymentBill.customers?.name} · {paymentBill.bill_number} · due {formatInr(dueFor(paymentBill))}</p></div><button type="button" className="icon-button" onClick={() => setPaymentBill(null)} aria-label="Close"><X size={17} /></button></div><label className="field-label">Amount<input inputMode="decimal" value={paymentAmount} onChange={(event) => setPaymentAmount(event.target.value)} required /></label><label className="field-label">Payment mode<select value={paymentMode} onChange={(event) => setPaymentMode(event.target.value as typeof paymentMode)}><option value="CASH">Cash</option><option value="UPI">UPI</option><option value="BANK_TRANSFER">Bank transfer</option><option value="CHEQUE">Cheque</option><option value="OTHER">Other</option></select></label><label className="field-label">Reference <small>Optional</small><input maxLength={120} value={paymentReference} onChange={(event) => setPaymentReference(event.target.value)} placeholder="Transaction or cheque number" /></label>{error && <div className="collection-message" role="alert"><AlertCircle size={15} />{error}</div>}<div className="module-dialog-actions"><button type="button" className="secondary-button" onClick={() => setPaymentBill(null)}>Cancel</button><button type="submit" className="primary-button" disabled={busy || !navigator.onLine}>{busy ? 'Saving…' : 'Record payment'}</button></div></form></div>}

      {statement && <div className="receipt-dialog" role="dialog" aria-modal="true" aria-label="Settlement statement preview"><div className="statement-dialog-card"><div className="receipt-dialog-head"><div><h2>A5 settlement statement</h2><p>{statement.billNumber} · {statement.customerName}</p></div><button className="icon-button" onClick={() => setStatement(null)} aria-label="Close statement"><X size={17} /></button></div><iframe title="A5 settlement statement preview" className="statement-preview" sandbox="" srcDoc={renderSettlementStatementHtml(statement)} /><div className="receipt-dialog-actions"><button className="secondary-button" onClick={() => setStatement(null)}>Close</button><button className="secondary-button" onClick={() => void exportStatement()}><Download size={15} /> Save PDF</button><button className="primary-button" onClick={() => void printStatement()}><Printer size={15} /> Print A5</button></div></div></div>}
    </section>
  );
}
