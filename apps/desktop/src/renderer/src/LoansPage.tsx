import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertCircle, ArrowDownLeft, ArrowUpRight, Check, Clock3, HandCoins, LoaderCircle, Plus, RefreshCw, Search, X } from 'lucide-react';
import { sumMoney } from '@dairyflow/domain';
import { dairyLocalDate, formatInr } from '@dairyflow/utils';
import { customerLoanCreateSchema, customerLoanPaymentSchema } from '@dairyflow/validation';
import type { DairySession } from '@dairyflow/shared';
import type { LocalLoanLedgerEntry, LocalLoanRecord, LoanSnapshot, LoanTransactionSnapshot } from '@dairyflow/database';
import type { LocalCustomerSearchResult } from '@dairyflow/database';
import { supabase } from './supabase.js';

interface LoanForm {
  customerId: string;
  loanCode: string;
  principalAmount: string;
  reductionPerCollection: string;
  startedOn: string;
  dueOn: string;
  notes: string;
}

const emptyForm = (timezone = 'Asia/Kolkata'): LoanForm => ({
  customerId: '', loanCode: '', principalAmount: '', reductionPerCollection: '0.00',
  startedOn: dairyLocalDate(new Date(), timezone), dueOn: '', notes: '',
});

const pageSize = 500;

export function LoansPage({ session }: { session: DairySession }) {
  const [loans, setLoans] = useState<readonly LocalLoanRecord[]>([]);
  const [customers, setCustomers] = useState<readonly LocalCustomerSearchResult[]>([]);
  const [query, setQuery] = useState('');
  const [showCreate, setShowCreate] = useState(false);
  const [form, setForm] = useState<LoanForm>(() => emptyForm(session.dairyTimezone));
  const [selected, setSelected] = useState<LocalLoanRecord | null>(null);
  const [ledger, setLedger] = useState<readonly LocalLoanLedgerEntry[]>([]);
  const [showPayment, setShowPayment] = useState(false);
  const [payment, setPayment] = useState({ amount: '', note: '' });
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const canManage = session.role === 'OWNER' || session.role === 'MANAGER';

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      if (supabase && navigator.onLine) {
        const remoteLoans: {
          id: string; dairy_id: string; customer_id: string; loan_code: string; principal_amount: string;
          reduction_per_collection: string; started_on: string; due_on: string | null;
          status: LoanSnapshot['status']; created_at: string; version: number;
        }[] = [];
        for (let from = 0; ; from += pageSize) {
          const { data, error: queryError } = await supabase.from('loans')
            .select('id, dairy_id, customer_id, loan_code, principal_amount, reduction_per_collection, started_on, due_on, status, created_at, version')
            .eq('dairy_id', session.dairyId).order('created_at', { ascending: false }).range(from, from + pageSize - 1);
          if (queryError) throw new Error('The server loan list is unavailable.');
          const rows = (data ?? []) as unknown as typeof remoteLoans;
          remoteLoans.push(...rows);
          if (rows.length < pageSize) break;
        }

        if (remoteLoans.length) {
          const snapshots: LoanSnapshot[] = remoteLoans.map((row) => ({
            id: row.id, dairyId: row.dairy_id, customerId: row.customer_id, loanCode: row.loan_code,
            principalAmount: String(row.principal_amount), reductionPerCollection: String(row.reduction_per_collection),
            startedOn: row.started_on, dueOn: row.due_on, status: row.status,
            createdAt: row.created_at, version: row.version,
          }));
          await window.dairyFlow.local.upsertLoans(snapshots);
        }

        const loanIds = remoteLoans.map((row) => row.id);
        for (let start = 0; start < loanIds.length; start += 100) {
          const ids = loanIds.slice(start, start + 100);
          for (let from = 0; ; from += pageSize) {
            const { data, error: ledgerError } = await supabase.from('loan_transactions')
              .select('id, dairy_id, loan_id, collection_id, idempotency_key, kind, amount, note, created_by, created_at')
              .eq('dairy_id', session.dairyId).in('loan_id', ids).order('created_at', { ascending: false }).range(from, from + pageSize - 1);
            if (ledgerError) throw new Error('The server loan ledger is unavailable.');
            const rows = (data ?? []) as unknown as {
              id: string; dairy_id: string; loan_id: string; collection_id: string | null; idempotency_key: string;
              kind: string; amount: string; note: string | null; created_by: string; created_at: string;
            }[];
            if (rows.length) {
              const transactions: LoanTransactionSnapshot[] = rows.map((row) => ({
                id: row.id, dairyId: row.dairy_id, loanId: row.loan_id, collectionId: row.collection_id,
                idempotencyKey: row.idempotency_key, kind: row.kind, amount: String(row.amount), note: row.note,
                createdBy: row.created_by, createdAt: row.created_at,
              }));
              await window.dairyFlow.local.upsertLoanTransactions(transactions);
            }
            if (rows.length < pageSize) break;
          }
        }
      }
      const [cachedLoans, cachedCustomers] = await Promise.all([
        window.dairyFlow.local.listLoans(),
        window.dairyFlow.local.listCustomers(),
      ]);
      setLoans(cachedLoans);
      setCustomers(cachedCustomers);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Loan data could not be refreshed. Showing the saved local ledger.');
      try {
        setLoans(await window.dairyFlow.local.listLoans());
        setCustomers(await window.dairyFlow.local.listCustomers());
      } catch {
        setLoans([]);
        setCustomers([]);
      }
    } finally {
      setLoading(false);
    }
  }, [session.dairyId]);

  useEffect(() => { void load(); }, [load]);

  const visibleLoans = useMemo(() => {
    const term = query.trim().toLocaleLowerCase();
    if (!term) return loans;
    return loans.filter((loan) => [loan.loanCode, loan.customerCode, loan.customerName, loan.mobile ?? '']
      .some((value) => value.toLocaleLowerCase().includes(term)));
  }, [loans, query]);
  const outstanding = useMemo(() => sumMoney(loans.filter((loan) => loan.status === 'ACTIVE' || loan.status === 'PAUSED')
    .map((loan) => loan.outstanding)), [loans]);
  const activeCount = loans.filter((loan) => loan.status === 'ACTIVE').length;

  const openLedger = async (loan: LocalLoanRecord) => {
    setSelected(loan);
    setError('');
    try { setLedger(await window.dairyFlow.local.listLoanLedger(loan.id)); }
    catch { setLedger([]); setError('The local loan ledger could not be opened.'); }
  };

  const createLoan = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(''); setSuccess('');
    if (!supabase || !navigator.onLine) { setError('Connect to the internet to create a loan.'); return; }
    const parsed = customerLoanCreateSchema.safeParse({
      ...form, dueOn: form.dueOn || null,
    });
    if (!parsed.success) { setError(parsed.error.issues[0]?.message ?? 'Check the loan details.'); return; }
    setBusy(true);
    const loanId = crypto.randomUUID();
    try {
      const { error: rpcError } = await supabase.rpc('create_customer_loan', {
        p_loan_id: loanId,
        p_dairy_id: session.dairyId,
        p_customer_id: parsed.data.customerId,
        p_loan_code: parsed.data.loanCode,
        p_principal_amount: parsed.data.principalAmount,
        p_reduction_per_collection: parsed.data.reductionPerCollection,
        p_started_on: parsed.data.startedOn,
        p_due_on: parsed.data.dueOn,
        p_notes: parsed.data.notes,
        p_idempotency_key: crypto.randomUUID(),
      });
      if (rpcError) throw new Error(rpcError.code === '23505' ? 'That loan code is already used in this dairy.' : 'The loan could not be created. Check your dairy permissions and connection.');
      await load();
      setForm(emptyForm(session.dairyTimezone)); setShowCreate(false);
      setSuccess(`Loan ${parsed.data.loanCode} was recorded.`);
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'The loan could not be created.'); }
    finally { setBusy(false); }
  };

  const recordPayment = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!supabase || !navigator.onLine || !selected) { setError('Connect to the internet to record a loan payment.'); return; }
    const parsed = customerLoanPaymentSchema.safeParse(payment);
    if (!parsed.success) { setError(parsed.error.issues[0]?.message ?? 'Check the payment details.'); return; }
    setBusy(true); setError(''); setSuccess('');
    try {
      const { error: rpcError } = await supabase.rpc('record_customer_loan_payment', {
        p_transaction_id: crypto.randomUUID(),
        p_dairy_id: session.dairyId,
        p_loan_id: selected.id,
        p_idempotency_key: crypto.randomUUID(),
        p_amount: parsed.data.amount,
        p_note: parsed.data.note,
      });
      if (rpcError) throw new Error(rpcError.message.includes('outstanding loan balance') ? 'Payment cannot be greater than the outstanding loan balance.' : 'The loan payment could not be recorded.');
      await load();
      setShowPayment(false); setPayment({ amount: '', note: '' });
      setSuccess(`Payment of ${formatInr(parsed.data.amount)} was added to the loan ledger.`);
      const updated = (await window.dairyFlow.local.listLoans()).find((loan) => loan.id === selected.id);
      if (updated) { setSelected(updated); setLedger(await window.dairyFlow.local.listLoanLedger(updated.id)); }
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'The loan payment could not be recorded.'); }
    finally { setBusy(false); }
  };

  const changeStatus = async (loan: LocalLoanRecord, status: LoanSnapshot['status']) => {
    if (!supabase || !navigator.onLine) { setError('Connect to the internet to change loan status.'); return; }
    setBusy(true); setError(''); setSuccess('');
    try {
      const { error: rpcError } = await supabase.rpc('set_customer_loan_status', {
        p_dairy_id: session.dairyId, p_loan_id: loan.id, p_status: status, p_expected_version: loan.version,
      });
      if (rpcError) throw new Error(rpcError.code === '40001' ? 'This loan changed on another device. Refresh and try again.' : 'The loan status could not be changed.');
      await load();
      if (selected?.id === loan.id) setSelected((await window.dairyFlow.local.listLoans()).find((row) => row.id === loan.id) ?? null);
      setSuccess(`Loan ${loan.loanCode} is now ${status.toLowerCase()}.`);
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'The loan status could not be changed.'); }
    finally { setBusy(false); }
  };

  if (!canManage) return <section className="module-page"><div className="inline-error">Loan management requires owner or manager access.</div></section>;

  return (
    <section className="module-page">
      <div className="collection-page-heading">
        <div><div className="eyebrow">CUSTOMER LEDGER</div><h1>Loans</h1><p>Principal, collection recovery, and manual payments stay in an auditable loan ledger.</p></div>
        <div className="loan-heading-actions"><button className="refresh-button" onClick={() => void load()} disabled={loading}><RefreshCw size={14} className={loading ? 'spin' : ''} /> Refresh</button><button className="primary-button" onClick={() => { setForm(emptyForm(session.dairyTimezone)); setError(''); setShowCreate(true); }}><Plus size={16} /> New loan</button></div>
      </div>
      {success && <div className="success-banner"><span><Check size={15} /></span>{success}<button onClick={() => setSuccess('')} aria-label="Dismiss"><X size={15} /></button></div>}
      {error && <div className="inline-error" role="alert"><AlertCircle size={15} />{error}</div>}
      <div className="loan-summary-grid">
        <article className="loan-summary-card"><span><HandCoins size={16} /> Outstanding principal</span><strong>{formatInr(outstanding)}</strong><small>Active and paused loans</small></article>
        <article className="loan-summary-card"><span><Clock3 size={16} /> Active loans</span><strong>{activeCount}</strong><small>Collection recovery enabled</small></article>
        <article className="loan-summary-card"><span><ArrowDownLeft size={16} /> Loan accounts</span><strong>{loans.length}</strong><small>Cached for offline recovery calculation</small></article>
      </div>
      <section className="panel module-panel loan-panel">
        <div className="panel-heading customer-list-heading"><div><h2>Loan accounts</h2><p>Balances are calculated from principal and ledger entries</p></div><label className="module-search"><Search size={15} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search customer or loan" aria-label="Search loans" /></label></div>
        {loading && !loans.length ? <div className="empty-state"><LoaderCircle className="spin" size={20} /><p>Loading the local loan ledger…</p></div>
          : visibleLoans.length ? <div className="module-table-wrap"><table className="module-table loan-table"><thead><tr><th>Loan</th><th>Customer</th><th>Started</th><th>Deduction / collection</th><th>Outstanding</th><th>Status</th><th>Actions</th></tr></thead><tbody>{visibleLoans.map((loan) => <tr key={loan.id}>
            <td className="customer-code-cell">{loan.loanCode}<small>Principal {formatInr(loan.principalAmount)}</small></td>
            <td>{loan.customerName}<small>{loan.customerCode} · {loan.mobile ?? 'No mobile'}</small></td>
            <td>{displayDate(loan.startedOn)}<small>{loan.dueOn ? `Due ${displayDate(loan.dueOn)}` : 'No due date'}</small></td>
            <td>{formatInr(loan.reductionPerCollection)}</td>
            <td className="amount-cell">{formatInr(loan.outstanding)}</td>
            <td><span className={`status-pill ${loan.status === 'ACTIVE' ? 'good' : loan.status === 'PAUSED' ? 'pending' : 'bad'}`}>{loan.status}</span></td>
            <td><div className="loan-actions"><button className="table-action" onClick={() => void openLedger(loan)} title="View loan ledger" aria-label={`View ${loan.loanCode} ledger`}><ArrowUpRight size={14} /></button>{['ACTIVE', 'PAUSED'].includes(loan.status) && <>
              <button className="table-action" disabled={busy || !navigator.onLine} onClick={() => { setSelected(loan); setPayment({ amount: '', note: '' }); setShowPayment(true); }} title="Record payment" aria-label={`Record payment for ${loan.loanCode}`}><ArrowDownLeft size={14} /></button>
              {loan.status === 'ACTIVE' ? <button className="table-action" disabled={busy || !navigator.onLine} onClick={() => void changeStatus(loan, 'PAUSED')} title="Pause loan" aria-label={`Pause ${loan.loanCode}`}><Clock3 size={14} /></button> : <button className="table-action" disabled={busy || !navigator.onLine} onClick={() => void changeStatus(loan, 'ACTIVE')} title="Resume loan" aria-label={`Resume ${loan.loanCode}`}><Check size={14} /></button>}
              <button className="table-action danger-action" disabled={busy || !navigator.onLine} onClick={() => { if (window.confirm(`Cancel ${loan.loanCode}? Its remaining balance will be recorded as a cancellation entry.`)) void changeStatus(loan, 'CANCELLED'); }} title="Cancel loan" aria-label={`Cancel ${loan.loanCode}`}><X size={14} /></button>
            </>}</div></td>
          </tr>)}</tbody></table></div>
          : <div className="empty-state"><span className="empty-icon"><HandCoins size={21} /></span><strong>{query ? 'No matching loans' : 'No loan accounts yet'}</strong><p>{query ? 'Try another loan code, customer name, or customer code.' : 'Create a loan account to begin tracking principal and collection deductions.'}</p></div>}
      </section>
      {!navigator.onLine && <div className="module-info"><span className="offline-dot" /> Loan balances remain available offline for collection recovery. Creating loans, recording repayments, and changing status need a connection.</div>}

      {showCreate && <div className="module-dialog-scrim" role="dialog" aria-modal="true" aria-label="Create loan"><form className="module-dialog loan-form" onSubmit={(event) => void createLoan(event)}>
        <div className="module-dialog-heading"><div><h2>New customer loan</h2><p>Record principal separately from repayments and milk deductions.</p></div><button type="button" className="icon-button" onClick={() => setShowCreate(false)} aria-label="Close"><X size={17} /></button></div>
        <div className="collection-fields customer-form-grid">
          <label className="field-label full-field">Customer<select required value={form.customerId} onChange={(event) => setForm((state) => ({ ...state, customerId: event.target.value }))}><option value="">Select an active customer</option>{customers.map((customer) => <option key={customer.id} value={customer.id}>{customer.customer_code} · {customer.name}</option>)}</select></label>
          <label className="field-label">Loan code<input required maxLength={32} value={form.loanCode} onChange={(event) => setForm((state) => ({ ...state, loanCode: event.target.value.toUpperCase() }))} placeholder="e.g. LN-001" /></label>
          <label className="field-label">Principal amount<input required inputMode="decimal" value={form.principalAmount} onChange={(event) => setForm((state) => ({ ...state, principalAmount: event.target.value }))} placeholder="5000.00" /></label>
          <label className="field-label">Deduction per collection<input required inputMode="decimal" value={form.reductionPerCollection} onChange={(event) => setForm((state) => ({ ...state, reductionPerCollection: event.target.value }))} placeholder="100.00" /></label>
          <label className="field-label">Start date<input required type="date" value={form.startedOn} onChange={(event) => setForm((state) => ({ ...state, startedOn: event.target.value }))} /></label>
          <label className="field-label">Due date <small>Optional</small><input type="date" value={form.dueOn} onChange={(event) => setForm((state) => ({ ...state, dueOn: event.target.value }))} /></label>
          <label className="field-label full-field">Notes<textarea maxLength={500} value={form.notes} onChange={(event) => setForm((state) => ({ ...state, notes: event.target.value }))} placeholder="Optional loan details" /></label>
        </div>
        <div className="module-dialog-actions"><button type="button" className="secondary-button" onClick={() => setShowCreate(false)}>Cancel</button><button className="primary-button" type="submit" disabled={busy || !navigator.onLine}>{busy ? 'Saving…' : 'Create loan'}</button></div>
      </form></div>}

      {showPayment && selected && <div className="module-dialog-scrim" role="dialog" aria-modal="true" aria-label="Record loan payment"><form className="module-dialog payment-dialog loan-form" onSubmit={(event) => void recordPayment(event)}>
        <div className="module-dialog-heading"><div><h2>Record loan payment</h2><p>{selected.loanCode} · balance {formatInr(selected.outstanding)}</p></div><button type="button" className="icon-button" onClick={() => setShowPayment(false)} aria-label="Close"><X size={17} /></button></div>
        <label className="field-label">Amount<input required inputMode="decimal" value={payment.amount} onChange={(event) => setPayment((state) => ({ ...state, amount: event.target.value }))} placeholder="500.00" /></label>
        <label className="field-label">Note<input maxLength={500} value={payment.note} onChange={(event) => setPayment((state) => ({ ...state, note: event.target.value }))} placeholder="Cash repayment, UPI reference, etc." /></label>
        <div className="module-dialog-actions"><button type="button" className="secondary-button" onClick={() => setShowPayment(false)}>Cancel</button><button className="primary-button" type="submit" disabled={busy || !navigator.onLine}>{busy ? 'Saving…' : 'Record payment'}</button></div>
      </form></div>}

      {selected && !showPayment && <div className="module-dialog-scrim" role="dialog" aria-modal="true" aria-label={`${selected.loanCode} ledger`}><section className="module-dialog loan-ledger-dialog">
        <div className="module-dialog-heading"><div><h2>{selected.loanCode} ledger</h2><p>{selected.customerName} · outstanding {formatInr(selected.outstanding)}</p></div><button type="button" className="icon-button" onClick={() => { setSelected(null); setLedger([]); }} aria-label="Close"><X size={17} /></button></div>
        {ledger.length ? <div className="loan-ledger-list">{ledger.map((entry) => <article className="loan-ledger-row" key={entry.id}><span className="loan-ledger-icon"><HandCoins size={15} /></span><div><strong>{ledgerTitle(entry.kind)}</strong><small>{new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(entry.createdAt))}{entry.note ? ` · ${entry.note}` : ''}</small></div><b className={entry.amount.startsWith('-') ? 'ledger-credit' : 'ledger-debit'}>{formatInr(entry.amount)}</b></article>)}</div>
          : <div className="empty-state"><span className="empty-icon"><HandCoins size={21} /></span><strong>No ledger entries</strong><p>The loan ledger will appear here as principal, repayments, and collection deductions are recorded.</p></div>}
        <div className="module-dialog-actions"><button type="button" className="secondary-button" onClick={() => { setSelected(null); setLedger([]); }}>Close ledger</button></div>
      </section></div>}
    </section>
  );
}

function displayDate(value: string): string { return value.split('-').reverse().join('/'); }

function ledgerTitle(kind: string): string {
  const labels: Record<string, string> = {
    CREATED: 'Loan principal recorded', MANUAL_PAYMENT: 'Manual payment',
    COLLECTION_RECOVERY: 'Milk collection recovery', ADJUSTMENT: 'Balance adjustment',
    CANCELLATION: 'Loan cancelled', REVERSAL: 'Ledger reversal',
  };
  return labels[kind] ?? kind.replaceAll('_', ' ').toLowerCase();
}
