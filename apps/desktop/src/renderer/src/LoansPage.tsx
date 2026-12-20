import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertCircle, ArrowDownLeft, Check, Clock3, HandCoins, LoaderCircle, Plus, Printer, RefreshCw, Search, X } from 'lucide-react';
import { sumMoney } from '@dairyflow/domain';
import { dairyLocalDate, formatDairyDateTime, formatInr } from '@dairyflow/utils';
import type { LoanStatusPdfModel } from '@dairyflow/printing';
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

function projectEndDate(startDate: string, outstanding: string, perCollection: string, collectionsPerDay: number): string | null {
  const balance = Number(outstanding);
  const reduction = Number(perCollection);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !Number.isFinite(balance) || !Number.isFinite(reduction) || balance <= 0 || reduction <= 0) return null;
  const collectionCount = Math.ceil(balance / reduction);
  const days = Math.max(1, Math.ceil(collectionCount / Math.max(1, collectionsPerDay)));
  const finish = new Date(`${startDate}T12:00:00`);
  finish.setDate(finish.getDate() + days - 1);
  return `${finish.getFullYear()}-${String(finish.getMonth() + 1).padStart(2, '0')}-${String(finish.getDate()).padStart(2, '0')}`;
}

function activeCustomerLoan(loans: readonly LocalLoanRecord[], customerId: string): boolean {
  return loans.some((loan) => loan.customerId === customerId && ['ACTIVE', 'PAUSED'].includes(loan.status));
}

export function LoansPage({ session }: { session: DairySession }) {
  const [loans, setLoans] = useState<readonly LocalLoanRecord[]>([]);
  const [customers, setCustomers] = useState<readonly LocalCustomerSearchResult[]>([]);
  const [customerLookup, setCustomerLookup] = useState('');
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
  const selectedCustomer = customers.find((customer) => customer.customer_code === customerLookup.trim());
  const estimatedEndOn = selectedCustomer
    ? projectEndDate(form.startedOn, form.principalAmount, form.reductionPerCollection, 2)
    : null;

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
  useEffect(() => {
    const refresh = () => { void load(); };
    window.addEventListener('dairyflow:data-changed', refresh);
    return () => window.removeEventListener('dairyflow:data-changed', refresh);
  }, [load]);

  const visibleLoans = useMemo(() => {
    const term = query.trim().toLocaleLowerCase();
    if (!term) return loans;
    return loans.filter((loan) => loan.customerCode.toLocaleLowerCase().includes(term));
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
    if (!selectedCustomer || !form.customerId) { setError('Choose a customer by customer number from the list.'); return; }
    if (activeCustomerLoan(loans, selectedCustomer.id)) { setError('This customer already has an unfinished reduction. Complete it before creating another.'); return; }
    const parsed = customerLoanCreateSchema.safeParse({
      ...form, dueOn: estimatedEndOn,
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
      setForm(emptyForm(session.dairyTimezone)); setCustomerLookup(''); setShowCreate(false);
      setSuccess(`Reduction ${parsed.data.loanCode} was recorded.`);
      window.dispatchEvent(new Event('dairyflow:data-changed'));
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
      window.dispatchEvent(new Event('dairyflow:data-changed'));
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
      window.dispatchEvent(new Event('dairyflow:data-changed'));
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'The loan status could not be changed.'); }
    finally { setBusy(false); }
  };

  const exportLoanPdf = async (loan: LocalLoanRecord) => {
    setBusy(true); setError(''); setSuccess('');
    try {
      const entries = await window.dairyFlow.local.listLoanLedger(loan.id, 500);
      const startDate = loan.startedOn > dairyLocalDate(new Date(), session.dairyTimezone)
        ? loan.startedOn : dairyLocalDate(new Date(), session.dairyTimezone);
      const model: LoanStatusPdfModel = {
        dairyName: session.dairyName, dairyCode: session.dairyCode, loanCode: loan.loanCode,
        customerCode: loan.customerCode, customerName: loan.customerName, mobile: loan.mobile,
        principalAmount: loan.principalAmount, outstanding: loan.outstanding,
        reductionPerCollection: loan.reductionPerCollection, startedOn: displayDate(loan.startedOn),
        estimatedEndOn: projectEndDate(startDate, loan.outstanding, loan.reductionPerCollection, 2)
          ? displayDate(projectEndDate(startDate, loan.outstanding, loan.reductionPerCollection, 2)!) : null,
        status: loan.status, generatedAt: formatDairyDateTime(new Date(), session.dairyTimezone),
        entries: entries.map((entry) => ({
          kind: ledgerTitle(entry.kind),
          date: new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: session.dairyTimezone }).format(new Date(entry.createdAt)),
          amount: entry.amount, note: entry.note,
        })),
      };
      const result = await window.dairyFlow.exportLoanPdf(model);
      setSuccess(result === 'SAVED' ? `${loan.loanCode} reduction PDF saved.` : result === 'CANCELLED' ? 'PDF save cancelled.' : 'The reduction PDF could not be created.');
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'The reduction PDF could not be created.'); }
    finally { setBusy(false); }
  };

  if (!canManage) return <section className="module-page"><div className="inline-error">Loan management requires owner or manager access.</div></section>;

  return (
    <section className="module-page">
      <div className="collection-page-heading">
        <div><div className="eyebrow">CUSTOMER LEDGER</div><h1>Reduction</h1><p>Track customer advances, collection deductions, repayments, and the remaining balance.</p></div>
        <div className="loan-heading-actions"><button className="refresh-button" onClick={() => void load()} disabled={loading}><RefreshCw size={14} className={loading ? 'spin' : ''} /> Refresh</button><button className="primary-button" onClick={() => { const nextCode = String(loans.reduce((max, loan) => /^\d+$/.test(loan.loanCode) ? Math.max(max, Number(loan.loanCode)) : max, 0) + 1); setForm({ ...emptyForm(session.dairyTimezone), loanCode: nextCode }); setCustomerLookup(''); setError(''); setShowCreate(true); }}><Plus size={16} /> New reduction</button></div>
      </div>
      {success && <div className="success-banner"><span><Check size={15} /></span>{success}<button onClick={() => setSuccess('')} aria-label="Dismiss"><X size={15} /></button></div>}
      {error && <div className="inline-error" role="alert"><AlertCircle size={15} />{error}</div>}
      <div className="loan-summary-grid">
        <article className="loan-summary-card"><span><HandCoins size={16} /> Total outstanding reduction</span><strong>{formatInr(outstanding)}</strong><small>Open and paused accounts</small></article>
        <article className="loan-summary-card"><span><Clock3 size={16} /> Active reductions</span><strong>{activeCount}</strong><small>Collection deduction enabled</small></article>
        <article className="loan-summary-card"><span><ArrowDownLeft size={16} /> Reduction accounts</span><strong>{loans.length}</strong><small>Balances available for collection entry</small></article>
      </div>
      <section className="panel module-panel loan-panel">
        <div className="panel-heading customer-list-heading"><div><h2>Reduction accounts</h2><p>Balances update from collection deductions and recorded repayments</p></div><label className="module-search"><Search size={15} /><input inputMode="numeric" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search customer number" aria-label="Search reductions by customer number" /></label></div>
        {loading && !loans.length ? <div className="empty-state"><LoaderCircle className="spin" size={20} /><p>Loading the local loan ledger…</p></div>
          : visibleLoans.length ? <div className="module-table-wrap"><table className="module-table loan-table"><thead><tr><th>Reduction code</th><th>Customer</th><th>Start date</th><th>End date (estimate)</th><th>Deduction / collection</th><th>Outstanding</th><th>Status</th><th>Actions</th></tr></thead><tbody>{visibleLoans.map((loan) => {
            const estimated = projectEndDate(loan.startedOn > dairyLocalDate(new Date(), session.dairyTimezone) ? loan.startedOn : dairyLocalDate(new Date(), session.dairyTimezone), loan.outstanding, loan.reductionPerCollection, 2);
            return <tr key={loan.id}>
            <td className="customer-code-cell">{loan.loanCode}<small>Principal {formatInr(loan.principalAmount)}</small></td>
            <td>{loan.customerName}<small>{loan.customerCode} · {loan.mobile ?? 'No mobile'}</small></td>
            <td>{displayDate(loan.startedOn)}</td>
            <td>{estimated ? displayDate(estimated) : '—'}<small>Based on two deductions per day</small></td>
            <td>{formatInr(loan.reductionPerCollection)}</td>
            <td className="amount-cell">{formatInr(loan.outstanding)}</td>
            <td><span className={`status-pill ${loan.status === 'ACTIVE' ? 'good' : loan.status === 'PAUSED' ? 'pending' : 'bad'}`}>{loan.status}</span></td>
            <td><div className="loan-actions"><button className="secondary-button compact-action" disabled={busy} onClick={() => void openLedger(loan)}>Ledger</button><button className="secondary-button compact-action" disabled={busy} onClick={() => void exportLoanPdf(loan)}><Printer size={12} /> PDF</button>{['ACTIVE', 'PAUSED'].includes(loan.status) && <>
              <button className="secondary-button compact-action" disabled={busy || !navigator.onLine} onClick={() => { setSelected(loan); setPayment({ amount: '', note: '' }); setShowPayment(true); }}>Record payment</button>
              {loan.status === 'ACTIVE' ? <button className="secondary-button compact-action" disabled={busy || !navigator.onLine} onClick={() => void changeStatus(loan, 'PAUSED')}>Pause</button> : <button className="secondary-button compact-action" disabled={busy || !navigator.onLine} onClick={() => void changeStatus(loan, 'ACTIVE')}>Resume</button>}
              <button className="danger-button compact-action" disabled={busy || !navigator.onLine} onClick={() => { if (window.confirm(`Cancel reduction ${loan.loanCode}? Its remaining balance will be recorded as a cancellation entry.`)) void changeStatus(loan, 'CANCELLED'); }}>Cancel</button>
            </>}</div></td>
          </tr>})}</tbody></table></div>
          : <div className="empty-state"><span className="empty-icon"><HandCoins size={21} /></span><strong>{query ? 'No reductions for this customer number' : 'No reduction accounts yet'}</strong><p>{query ? 'Check the customer number and try again.' : 'Create a reduction account to begin tracking principal and collection deductions.'}</p></div>}
      </section>
      {!navigator.onLine && <div className="module-info"><span className="offline-dot" /> Loan balances remain available offline for collection recovery. Creating loans, recording repayments, and changing status need a connection.</div>}

      {showCreate && <div className="module-dialog-scrim" role="dialog" aria-modal="true" aria-label="Create reduction"><form className="module-dialog loan-form" onSubmit={(event) => void createLoan(event)}>
        <div className="module-dialog-heading"><div><h2>New customer reduction</h2><p>Customer number, principal, and automatic collection deduction.</p></div><button type="button" className="icon-button" onClick={() => setShowCreate(false)} aria-label="Close"><X size={17} /></button></div>
        <div className="collection-fields customer-form-grid">
          <label className="field-label full-field">Customer number<input required list="reduction-customer-options" inputMode="numeric" value={customerLookup} onChange={(event) => { const value = event.target.value; setCustomerLookup(value); const match = customers.find((customer) => customer.customer_code === value.trim()); setForm((state) => ({ ...state, customerId: match?.id ?? '' })); }} placeholder="Search customer number" /><datalist id="reduction-customer-options">{customers.filter((customer) => customer.active === 1).map((customer) => <option key={customer.id} value={customer.customer_code}>{customer.name}</option>)}</datalist></label>
          {selectedCustomer && activeCustomerLoan(loans, selectedCustomer.id) && <div className="collection-message full-field" role="alert"><AlertCircle size={15} />This customer already has an unfinished reduction. Complete it before adding another.</div>}
          <label className="field-label">Reduction code<input required readOnly value={form.loanCode} aria-label="Automatically assigned reduction code" /></label>
          <label className="field-label">Principal amount<input required inputMode="decimal" value={form.principalAmount} onChange={(event) => setForm((state) => ({ ...state, principalAmount: event.target.value }))} placeholder="5000.00" /></label>
          <label className="field-label">Reduction per collection<input required inputMode="decimal" value={form.reductionPerCollection} onChange={(event) => setForm((state) => ({ ...state, reductionPerCollection: event.target.value }))} placeholder="100.00" /></label>
          <label className="field-label">Start date<input required type="date" value={form.startedOn} onChange={(event) => setForm((state) => ({ ...state, startedOn: event.target.value }))} /></label>
          <label className="field-label">Estimated end date<input readOnly value={estimatedEndOn ? displayDate(estimatedEndOn) : 'Enter a positive amount and reduction'} /><small>Estimate assumes two deductions per day.</small></label>
          <label className="field-label full-field">Notes<textarea maxLength={500} value={form.notes} onChange={(event) => setForm((state) => ({ ...state, notes: event.target.value }))} placeholder="Optional loan details" /></label>
        </div>
        <div className="module-dialog-actions"><button type="button" className="secondary-button" onClick={() => setShowCreate(false)}>Cancel</button><button className="primary-button" type="submit" disabled={busy || !navigator.onLine || !selectedCustomer || activeCustomerLoan(loans, selectedCustomer.id)}>{busy ? 'Saving…' : 'Create reduction'}</button></div>
      </form></div>}

      {showPayment && selected && <div className="module-dialog-scrim" role="dialog" aria-modal="true" aria-label="Record reduction payment"><form className="module-dialog payment-dialog loan-form" onSubmit={(event) => void recordPayment(event)}>
        <div className="module-dialog-heading"><div><h2>Record repayment</h2><p>Reduction {selected.loanCode} · balance {formatInr(selected.outstanding)}</p></div><button type="button" className="icon-button" onClick={() => setShowPayment(false)} aria-label="Close"><X size={17} /></button></div>
        <label className="field-label">Amount<input required inputMode="decimal" value={payment.amount} onChange={(event) => setPayment((state) => ({ ...state, amount: event.target.value }))} placeholder="500.00" /></label>
        <label className="field-label">Note<input maxLength={500} value={payment.note} onChange={(event) => setPayment((state) => ({ ...state, note: event.target.value }))} placeholder="Cash repayment, UPI reference, etc." /></label>
        <div className="module-dialog-actions"><button type="button" className="secondary-button" onClick={() => setShowPayment(false)}>Cancel</button><button className="primary-button" type="submit" disabled={busy || !navigator.onLine}>{busy ? 'Saving…' : 'Record repayment'}</button></div>
      </form></div>}

      {selected && !showPayment && <div className="module-dialog-scrim" role="dialog" aria-modal="true" aria-label={`${selected.loanCode} reduction ledger`}><section className="module-dialog loan-ledger-dialog">
        <div className="module-dialog-heading"><div><h2>{selected.loanCode} reduction ledger</h2><p>{selected.customerName} · outstanding {formatInr(selected.outstanding)}</p></div><button type="button" className="icon-button" onClick={() => { setSelected(null); setLedger([]); }} aria-label="Close"><X size={17} /></button></div>
        {ledger.length ? <div className="loan-ledger-list">{ledger.map((entry) => <article className="loan-ledger-row" key={entry.id}><span className="loan-ledger-icon"><HandCoins size={15} /></span><div><strong>{ledgerTitle(entry.kind)}</strong><small>{new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(entry.createdAt))}{entry.note ? ` · ${entry.note}` : ''}</small></div><b className={entry.amount.startsWith('-') ? 'ledger-credit' : 'ledger-debit'}>{formatInr(entry.amount)}</b></article>)}</div>
          : <div className="empty-state"><span className="empty-icon"><HandCoins size={21} /></span><strong>No ledger entries</strong><p>The loan ledger will appear here as principal, repayments, and collection deductions are recorded.</p></div>}
        <div className="module-dialog-actions"><button type="button" className="secondary-button" onClick={() => { setSelected(null); setLedger([]); }}>Close ledger</button><button type="button" className="primary-button" disabled={busy} onClick={() => void exportLoanPdf(selected)}><Printer size={14} /> Save reduction PDF</button></div>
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
