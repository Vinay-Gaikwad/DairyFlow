import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, StyleSheet, View } from 'react-native';
import { LocalizedText as Text, LocalizedInput as TextInput } from './localization';
import * as Network from 'expo-network';
import * as Crypto from 'expo-crypto';
import { AlertCircle, ArrowDownLeft, Check, Clock3, HandCoins, Plus, RefreshCw, Search, X } from 'lucide-react-native';
import { sumMoney } from '@dairyflow/domain';
import * as Print from 'expo-print';
import { renderLoanStatusHtml, type LoanStatusPdfModel } from '@dairyflow/printing';
import type { LocalCustomerSearchResult, LocalLoanLedgerEntry, LocalLoanRecord, LoanSnapshot, LoanTransactionSnapshot } from '@dairyflow/database/local-store';
import type { DairySession } from '@dairyflow/shared';
import { dairyLocalDate, formatDairyDateTime, formatInr } from '@dairyflow/utils';
import { customerLoanCreateSchema, customerLoanPaymentSchema } from '@dairyflow/validation';
import { getMobileStore } from './mobile-store';
import { supabase } from './supabase';

interface LoanForm {
  customerId: string;
  loanCode: string;
  principalAmount: string;
  reductionPerCollection: string;
  startedOn: string;
  dueOn: string;
  notes: string;
}

const emptyForm = (timezone: string): LoanForm => ({
  customerId: '', loanCode: '', principalAmount: '', reductionPerCollection: '0.00',
  startedOn: dairyLocalDate(new Date(), timezone), dueOn: '', notes: '',
});
const pageSize = 500;

function projectEndDate(startDate: string, outstanding: string, perCollection: string): string | null {
  const balance = Number(outstanding); const deduction = Number(perCollection);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !Number.isFinite(balance) || !Number.isFinite(deduction) || balance <= 0 || deduction <= 0) return null;
  const days = Math.max(1, Math.ceil(Math.ceil(balance / deduction) / 2));
  const finish = new Date(`${startDate}T12:00:00`); finish.setDate(finish.getDate() + days - 1);
  return `${finish.getFullYear()}-${String(finish.getMonth() + 1).padStart(2, '0')}-${String(finish.getDate()).padStart(2, '0')}`;
}

export function MobileLoans({ session }: { session: DairySession }) {
  const timezone = session.dairyTimezone ?? 'Asia/Kolkata';
  const canManage = session.role === 'OWNER' || session.role === 'MANAGER';
  const [loans, setLoans] = useState<readonly LocalLoanRecord[]>([]);
  const [customers, setCustomers] = useState<readonly LocalCustomerSearchResult[]>([]);
  const [search, setSearch] = useState('');
  const [customerSearch, setCustomerSearch] = useState('');
  const [form, setForm] = useState<LoanForm>(() => emptyForm(timezone));
  const [showCreate, setShowCreate] = useState(false);
  const [paymentLoanId, setPaymentLoanId] = useState('');
  const [payment, setPayment] = useState({ amount: '', note: '' });
  const [ledgerLoanId, setLedgerLoanId] = useState('');
  const [ledger, setLedger] = useState<readonly LocalLoanLedgerEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [online, setOnline] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const createAttempt = useRef<{ signature: string; loanId: string; idempotencyKey: string } | null>(null);
  const paymentAttempt = useRef<{ signature: string; transactionId: string; idempotencyKey: string } | null>(null);

  const readLocal = useCallback(() => {
    setLoans(getMobileStore().listLoans());
    setCustomers(getMobileStore().listCustomers());
  }, []);

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const network = await Network.getNetworkStateAsync().catch(() => null);
      const connected = Boolean(network?.isConnected && network.isInternetReachable !== false);
      setOnline(connected);
      if (connected && supabase) {
        const remoteLoans: {
          id: string; dairy_id: string; customer_id: string; loan_code: string; principal_amount: string;
          reduction_per_collection: string; started_on: string; due_on: string | null;
          status: LoanSnapshot['status']; created_at: string; version: number;
        }[] = [];
        for (let start = 0; ; start += pageSize) {
          const { data, error: queryError } = await supabase.from('loans')
            .select('id, dairy_id, customer_id, loan_code, principal_amount, reduction_per_collection, started_on, due_on, status, created_at, version')
            .eq('dairy_id', session.dairyId).order('created_at', { ascending: false }).range(start, start + pageSize - 1);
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
          getMobileStore().upsertLoans(snapshots);
        }
        const loanIds = remoteLoans.map((row) => row.id);
        for (let start = 0; start < loanIds.length; start += 100) {
          const ids = loanIds.slice(start, start + 100);
          const batchTransactions: LoanTransactionSnapshot[] = [];
          for (let offset = 0; ; offset += pageSize) {
            const { data, error: ledgerError } = await supabase.from('loan_transactions')
              .select('id, dairy_id, loan_id, collection_id, idempotency_key, kind, amount, note, created_by, created_at')
              .eq('dairy_id', session.dairyId).in('loan_id', ids).order('created_at', { ascending: false }).range(offset, offset + pageSize - 1);
            if (ledgerError) throw new Error('The server loan ledger is unavailable.');
            const rows = (data ?? []) as unknown as {
              id: string; dairy_id: string; loan_id: string; collection_id: string | null; idempotency_key: string;
              kind: string; amount: string; note: string | null; created_by: string; created_at: string;
            }[];
            batchTransactions.push(...rows.map((row) => ({
              id: row.id, dairyId: row.dairy_id, loanId: row.loan_id, collectionId: row.collection_id,
              idempotencyKey: row.idempotency_key, kind: row.kind, amount: String(row.amount), note: row.note,
              createdBy: row.created_by, createdAt: row.created_at,
            })));
            if (rows.length < pageSize) break;
          }
          if (batchTransactions.length) getMobileStore().upsertLoanTransactions(batchTransactions);
        }
      } else if (connected && !supabase) {
        throw new Error('Configure the dairy backend before refreshing the loan ledger.');
      }
      readLocal();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to refresh loans. Showing the saved local ledger.');
      try { readLocal(); } catch { setLoans([]); setCustomers([]); }
    } finally { setLoading(false); }
  }, [readLocal, session.dairyId]);

  useEffect(() => { void load(); }, [load]);

  const visibleLoans = useMemo(() => {
    const term = search.trim().toLocaleLowerCase();
    return term ? loans.filter((loan) => loan.customerCode.toLocaleLowerCase().includes(term)) : loans;
  }, [loans, search]);
  const customerMatches = useMemo(() => {
    const term = customerSearch.trim().toLocaleLowerCase();
    if (!term) return [];
    return customers.filter((customer) => customer.customer_code.toLocaleLowerCase().includes(term)).slice(0, 12);
  }, [customerSearch, customers]);
  const selectedCustomer = customers.find((customer) => customer.id === form.customerId);
  const selectedHasOpenLoan = Boolean(selectedCustomer && loans.some((loan) => loan.customerId === selectedCustomer.id && ['ACTIVE', 'PAUSED'].includes(loan.status)));
  const estimatedEndOn = projectEndDate(form.startedOn, form.principalAmount, form.reductionPerCollection);
  const outstanding = useMemo(() => sumMoney(loans
    .filter((loan) => loan.status === 'ACTIVE' || loan.status === 'PAUSED').map((loan) => loan.outstanding)), [loans]);
  const activeCount = loans.filter((loan) => loan.status === 'ACTIVE').length;

  const createLoan = async () => {
    setError(''); setMessage('');
    if (selectedHasOpenLoan) { setError('This customer already has an unfinished reduction. Complete it before creating another.'); return; }
    const parsed = customerLoanCreateSchema.safeParse({ ...form, dueOn: estimatedEndOn });
    if (!parsed.success) { setError(parsed.error.issues[0]?.message ?? 'Check the loan details.'); return; }
    const network = await Network.getNetworkStateAsync().catch(() => null);
    const connected = Boolean(network?.isConnected && network.isInternetReachable !== false);
    setOnline(connected);
    if (!connected) { setError('Connect to the internet to create a loan.'); return; }
    if (!supabase) { setError('Configure the dairy backend before creating a loan.'); return; }
    setBusy(true);
    try {
      const signature = JSON.stringify(parsed.data);
      if (!createAttempt.current || createAttempt.current.signature !== signature) {
        createAttempt.current = { signature, loanId: Crypto.randomUUID(), idempotencyKey: Crypto.randomUUID() };
      }
      const attempt = createAttempt.current;
      const { error: rpcError } = await supabase.rpc('create_customer_loan', {
        p_loan_id: attempt.loanId, p_dairy_id: session.dairyId,
        p_customer_id: parsed.data.customerId, p_loan_code: parsed.data.loanCode,
        p_principal_amount: parsed.data.principalAmount,
        p_reduction_per_collection: parsed.data.reductionPerCollection,
        p_started_on: parsed.data.startedOn, p_due_on: parsed.data.dueOn,
        p_notes: parsed.data.notes, p_idempotency_key: attempt.idempotencyKey,
      });
      if (rpcError) throw new Error(rpcError.code === '23505'
        ? 'That loan code is already used in this dairy.'
        : 'The loan could not be created. Check your dairy permissions and connection.');
      await load();
      createAttempt.current = null;
      setForm(emptyForm(timezone)); setCustomerSearch(''); setShowCreate(false);
      setMessage(`Loan ${parsed.data.loanCode} was recorded.`);
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'The loan could not be created.'); }
    finally { setBusy(false); }
  };

  const recordPayment = async (loan: LocalLoanRecord) => {
    setError(''); setMessage('');
    const parsed = customerLoanPaymentSchema.safeParse(payment);
    if (!parsed.success) { setError(parsed.error.issues[0]?.message ?? 'Check the payment details.'); return; }
    const network = await Network.getNetworkStateAsync().catch(() => null);
    const connected = Boolean(network?.isConnected && network.isInternetReachable !== false);
    setOnline(connected);
    if (!connected) { setError('Connect to the internet to record a loan payment.'); return; }
    if (!supabase) { setError('Configure the dairy backend before recording loan payments.'); return; }
    setBusy(true);
    try {
      const signature = `${loan.id}\u0000${sumMoney([parsed.data.amount])}\u0000${parsed.data.note}`;
      if (!paymentAttempt.current || paymentAttempt.current.signature !== signature) {
        paymentAttempt.current = { signature, transactionId: Crypto.randomUUID(), idempotencyKey: Crypto.randomUUID() };
      }
      const attempt = paymentAttempt.current;
      const { error: rpcError } = await supabase.rpc('record_customer_loan_payment', {
        p_transaction_id: attempt.transactionId, p_dairy_id: session.dairyId, p_loan_id: loan.id,
        p_idempotency_key: attempt.idempotencyKey, p_amount: parsed.data.amount, p_note: parsed.data.note,
      });
      if (rpcError) throw new Error(rpcError.message.includes('outstanding loan balance')
        ? 'Payment cannot be greater than the outstanding loan balance.'
        : 'The loan payment could not be recorded.');
      await load();
      paymentAttempt.current = null;
      setPaymentLoanId(''); setPayment({ amount: '', note: '' });
      setMessage(`Payment of ${formatInr(parsed.data.amount)} was added to the loan ledger.`);
      setLedger(getMobileStore().listLoanLedger(loan.id)); setLedgerLoanId(loan.id);
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'The loan payment could not be recorded.'); }
    finally { setBusy(false); }
  };

  const changeStatus = async (loan: LocalLoanRecord, status: LoanSnapshot['status']) => {
    const network = await Network.getNetworkStateAsync().catch(() => null);
    const connected = Boolean(network?.isConnected && network.isInternetReachable !== false);
    setOnline(connected);
    if (!connected) { setError('Connect to the internet to change loan status.'); return; }
    if (!supabase) { setError('Configure the dairy backend before changing loan status.'); return; }
    setBusy(true); setError(''); setMessage('');
    try {
      const { error: rpcError } = await supabase.rpc('set_customer_loan_status', {
        p_dairy_id: session.dairyId, p_loan_id: loan.id, p_status: status, p_expected_version: loan.version,
      });
      if (rpcError) throw new Error(rpcError.code === '40001'
        ? 'This loan changed on another device. Refresh and try again.'
        : 'The loan status could not be changed.');
      await load();
      setMessage(`Loan ${loan.loanCode} is now ${status.toLowerCase()}.`);
      if (ledgerLoanId === loan.id) setLedger(getMobileStore().listLoanLedger(loan.id));
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'The loan status could not be changed.'); }
    finally { setBusy(false); }
  };

  const confirmCancel = (loan: LocalLoanRecord) => Alert.alert(
    'Cancel this loan?',
    `The remaining ${formatInr(loan.outstanding)} will be recorded in the audit ledger.`,
    [{ text: 'Keep loan', style: 'cancel' }, { text: 'Cancel loan', style: 'destructive', onPress: () => void changeStatus(loan, 'CANCELLED') }],
  );

  const openLedger = (loan: LocalLoanRecord) => {
    try { setLedger(getMobileStore().listLoanLedger(loan.id)); setLedgerLoanId(loan.id); setPaymentLoanId(''); setError(''); }
    catch { setError('The local loan ledger could not be opened.'); }
  };

  const printLoan = async (loan: LocalLoanRecord) => {
    setBusy(true); setError('');
    try {
      const entries = getMobileStore().listLoanLedger(loan.id, 500);
      const today = dairyLocalDate(new Date(), timezone);
      const start = loan.startedOn > today ? loan.startedOn : today;
      const estimated = projectEndDate(start, loan.outstanding, loan.reductionPerCollection);
      const model: LoanStatusPdfModel = {
        dairyName: session.dairyName, dairyCode: session.dairyCode, loanCode: loan.loanCode,
        customerCode: loan.customerCode, customerName: loan.customerName, mobile: loan.mobile,
        principalAmount: loan.principalAmount, outstanding: loan.outstanding,
        reductionPerCollection: loan.reductionPerCollection, startedOn: displayDate(loan.startedOn),
        estimatedEndOn: estimated ? displayDate(estimated) : null, status: loan.status,
        generatedAt: formatDairyDateTime(new Date(), timezone),
        entries: entries.map((entry) => ({ kind: ledgerTitle(entry.kind),
          date: new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: timezone }).format(new Date(entry.createdAt)),
          amount: entry.amount, note: entry.note })),
      };
      await Print.printAsync({ html: renderLoanStatusHtml(model) });
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'The reduction status PDF could not be opened.'); }
    finally { setBusy(false); }
  };

  return <View style={styles.panel}>
    <View style={styles.heading}><View style={styles.headingText}><Text style={styles.title}>Reduction</Text><Text style={styles.subtitle}>Customer deductions, repayments and remaining balances.</Text></View><Pressable accessibilityLabel="Refresh reduction ledger" disabled={loading || busy} onPress={() => void load()} style={styles.refresh}><RefreshCw color="#425ff0" size={17} /></Pressable></View>
    <View style={styles.connection}><View style={[styles.dot, online ? styles.onlineDot : styles.offlineDot]} /><Text style={styles.connectionText}>{online ? 'Internet available' : 'Offline · using this phone’s saved loan ledger'}</Text></View>
    <View style={styles.metrics}><Metric label="Outstanding" value={formatInr(outstanding)} /><Metric label="Active loans" value={String(activeCount)} /><Metric label="Accounts" value={String(loans.length)} /></View>
    {error ? <View style={styles.error}><AlertCircle color="#ad4b4b" size={16} /><Text accessibilityRole="alert" style={styles.errorText}>{error}</Text></View> : null}
    {message ? <Text accessibilityLiveRegion="polite" style={styles.success}>{message}</Text> : null}
    {canManage ? <Pressable onPress={() => { const nextCode = String(loans.reduce((max, loan) => /^\d+$/.test(loan.loanCode) ? Math.max(max, Number(loan.loanCode)) : max, 0) + 1); setShowCreate((value) => !value); setError(''); setMessage(''); setForm({ ...emptyForm(timezone), loanCode: nextCode }); setCustomerSearch(''); }} style={styles.createButton}><Plus color="#fff" size={16} /><Text style={styles.createText}>{showCreate ? 'Close new reduction form' : 'New reduction'}</Text></Pressable> : null}
    {showCreate && canManage ? <View style={styles.form}>
      <Text style={styles.sectionTitle}>Create reduction</Text>
      <Field label="Find active customer by number" value={customerSearch} onChangeText={(value) => { setCustomerSearch(value.replace(/\D/g, '')); setForm((current) => ({ ...current, customerId: '' })); }} placeholder="Customer number" keyboardType="decimal-pad" />
      {!form.customerId && customerMatches.slice(0, 8).map((customer) => <Pressable key={customer.id} onPress={() => { setForm((current) => ({ ...current, customerId: customer.id })); setCustomerSearch(`${customer.customer_code} · ${customer.name}`); }} style={styles.customerOption}><Text style={styles.code}>{customer.customer_code}</Text><Text style={styles.customerName}>{customer.name}</Text><Text style={styles.meta}>{customer.milk_type}</Text></Pressable>)}
      {form.customerId ? <Text style={styles.selectedCustomer}>Customer selected · {customerSearch}</Text> : null}
      <Field label="Reduction code · assigned automatically" value={form.loanCode} onChangeText={() => undefined} placeholder="1" editable={false} />
      <Field label="Principal amount" value={form.principalAmount} onChangeText={(value) => setForm((current) => ({ ...current, principalAmount: value }))} placeholder="5000.00" keyboardType="decimal-pad" />
      <Field label="Deduction per collection" value={form.reductionPerCollection} onChangeText={(value) => setForm((current) => ({ ...current, reductionPerCollection: value }))} placeholder="100.00" keyboardType="decimal-pad" />
      <Field label="Start date · YYYY-MM-DD" value={form.startedOn} onChangeText={(value) => setForm((current) => ({ ...current, startedOn: value }))} placeholder="YYYY-MM-DD" />
      <Field label="Estimated end date · two deductions per day" value={estimatedEndOn ? displayDate(estimatedEndOn) : ''} onChangeText={() => undefined} placeholder="Enter principal and deduction" editable={false} />
      {selectedHasOpenLoan ? <Text style={styles.errorText}>This customer already has an unfinished reduction.</Text> : null}
      <Field label="Notes · optional" value={form.notes} onChangeText={(value) => setForm((current) => ({ ...current, notes: value }))} placeholder="Loan details" maxLength={500} />
      <Text style={styles.formHint}>New reductions need an internet connection. Every repayment and collection deduction appears in the audited ledger.</Text>
      <Pressable disabled={busy || !form.customerId || selectedHasOpenLoan} onPress={() => void createLoan()} style={[styles.actionButton, (busy || !form.customerId || selectedHasOpenLoan) && styles.disabled]}><Text style={styles.actionText}>{busy ? 'Saving…' : 'Create reduction'}</Text>{busy ? <ActivityIndicator color="#fff" size="small" /> : null}</Pressable>
    </View> : null}
    <View style={styles.search}><Search color="#8793a6" size={15} /><TextInput accessibilityLabel="Search reductions by customer number" value={search} onChangeText={(value) => setSearch(value.replace(/\D/g, ''))} placeholder="Customer number" placeholderTextColor="#aab3c1" keyboardType="numeric" style={styles.searchInput} /></View>
    {loading && loans.length === 0 ? <View style={styles.loading}><ActivityIndicator color="#425ff0" /><Text style={styles.subtitle}>Loading saved loan ledger…</Text></View> : visibleLoans.length ? visibleLoans.map((loan) => {
      const isLedgerOpen = ledgerLoanId === loan.id;
      const isPaymentOpen = paymentLoanId === loan.id;
      return <View key={loan.id} style={styles.loanCard}>
        <View style={styles.loanTop}><View style={styles.loanIdentity}><Text style={styles.loanCode}>{loan.loanCode}</Text><Text style={styles.customerName}>{loan.customerName} · {loan.customerCode}</Text></View><Text style={[styles.status, loan.status === 'ACTIVE' ? styles.activeStatus : loan.status === 'PAUSED' ? styles.pausedStatus : styles.closedStatus]}>{loan.status}</Text></View>
        <View style={styles.amountRow}><View><Text style={styles.meta}>Outstanding</Text><Text style={styles.balance}>{formatInr(loan.outstanding)}</Text></View><View style={styles.amountRight}><Text style={styles.meta}>Principal {formatInr(loan.principalAmount)}</Text><Text style={styles.meta}>Deduct {formatInr(loan.reductionPerCollection)} / collection</Text></View></View>
        <Text style={styles.meta}>Started {displayDate(loan.startedOn)} · Estimated end {projectEndDate(loan.startedOn > dairyLocalDate(new Date(), timezone) ? loan.startedOn : dairyLocalDate(new Date(), timezone), loan.outstanding, loan.reductionPerCollection) ? displayDate(projectEndDate(loan.startedOn > dairyLocalDate(new Date(), timezone) ? loan.startedOn : dairyLocalDate(new Date(), timezone), loan.outstanding, loan.reductionPerCollection)!) : '—'}</Text>
        <View style={styles.actions}>
          <Pressable onPress={() => isLedgerOpen ? setLedgerLoanId('') : openLedger(loan)} style={styles.secondaryAction}><HandCoins color="#405dec" size={14} /><Text style={styles.secondaryText}>{isLedgerOpen ? 'Hide ledger' : 'View ledger'}</Text></Pressable>
          <Pressable disabled={busy} onPress={() => void printLoan(loan)} style={[styles.secondaryAction, busy && styles.disabled]}><Text style={styles.secondaryText}>Print status PDF</Text></Pressable>
          {canManage && (loan.status === 'ACTIVE' || loan.status === 'PAUSED') ? <>
            <Pressable disabled={busy || !online} onPress={() => { setPaymentLoanId(isPaymentOpen ? '' : loan.id); setLedgerLoanId(''); setError(''); setPayment({ amount: '', note: '' }); }} style={[styles.secondaryAction, (busy || !online) && styles.disabled]}><ArrowDownLeft color="#405dec" size={14} /><Text style={styles.secondaryText}>Repay</Text></Pressable>
            <Pressable disabled={busy || !online} onPress={() => void changeStatus(loan, loan.status === 'ACTIVE' ? 'PAUSED' : 'ACTIVE')} style={[styles.secondaryAction, (busy || !online) && styles.disabled]}>{loan.status === 'ACTIVE' ? <Clock3 color="#405dec" size={14} /> : <Check color="#405dec" size={14} />}<Text style={styles.secondaryText}>{loan.status === 'ACTIVE' ? 'Pause' : 'Resume'}</Text></Pressable>
            <Pressable disabled={busy || !online} onPress={() => confirmCancel(loan)} style={[styles.secondaryAction, styles.cancelAction, (busy || !online) && styles.disabled]}><X color="#ae4f4a" size={14} /><Text style={styles.cancelText}>Cancel</Text></Pressable>
          </> : null}
        </View>
        {isPaymentOpen ? <View style={styles.subform}><Text style={styles.sectionTitle}>Record repayment</Text><Field label="Amount" value={payment.amount} onChangeText={(value) => setPayment((current) => ({ ...current, amount: value }))} placeholder="500.00" keyboardType="decimal-pad" /><Field label="Note · optional" value={payment.note} onChangeText={(value) => setPayment((current) => ({ ...current, note: value }))} placeholder="Cash repayment or reference" maxLength={500} /><Pressable disabled={busy || !online} onPress={() => void recordPayment(loan)} style={[styles.actionButton, (busy || !online) && styles.disabled]}><Text style={styles.actionText}>{busy ? 'Saving…' : 'Record repayment'}</Text></Pressable></View> : null}
        {isLedgerOpen ? <View style={styles.ledger}><Text style={styles.sectionTitle}>Ledger entries</Text>{ledger.length ? ledger.map((entry) => <View key={entry.id} style={styles.ledgerRow}><View style={styles.ledgerCopy}><Text style={styles.ledgerTitle}>{ledgerTitle(entry.kind)}</Text><Text style={styles.meta}>{new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(entry.createdAt))}{entry.note ? ` · ${entry.note}` : ''}</Text></View><Text style={[styles.ledgerAmount, entry.amount.startsWith('-') ? styles.credit : styles.debit]}>{formatInr(entry.amount)}</Text></View>) : <Text style={styles.meta}>No ledger entries are cached for this account.</Text>}</View> : null}
      </View>;
    }) : <View style={styles.empty}><HandCoins color="#8793a6" size={22} /><Text style={styles.emptyTitle}>{search ? 'No matching loans' : 'No loan accounts'}</Text><Text style={styles.subtitle}>{search ? 'Try a different loan code, customer or customer code.' : 'Loan accounts will appear here after they are loaded or created.'}</Text></View>}
    {!online ? <Text style={styles.formHint}>Loan balances and recovery history are available from the local ledger. New loans, repayments, and status changes need a server connection.</Text> : null}
  </View>;
}

function Field({ label, value, onChangeText, placeholder, keyboardType = 'default', autoCapitalize = 'none', maxLength = 64, editable = true }: {
  label: string; value: string; onChangeText: (value: string) => void; placeholder: string;
  keyboardType?: 'default' | 'decimal-pad'; autoCapitalize?: 'none' | 'characters'; maxLength?: number; editable?: boolean;
}) {
  return <View style={styles.field}><Text style={styles.label}>{label}</Text><TextInput accessibilityLabel={label} value={value} onChangeText={onChangeText} editable={editable} placeholder={placeholder} placeholderTextColor="#aab3c1" keyboardType={keyboardType} autoCapitalize={autoCapitalize} autoCorrect={false} maxLength={maxLength} style={[styles.input, !editable && styles.readOnlyInput]} /></View>;
}

function Metric({ label, value }: { label: string; value: string }) {
  return <View style={styles.metric}><Text style={styles.metricLabel}>{label}</Text><Text style={styles.metricValue}>{value}</Text></View>;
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

const styles = StyleSheet.create({
  panel: { padding: 15, borderRadius: 13, borderWidth: 1, borderColor: '#e8ecf2', backgroundColor: '#fff' },
  heading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  headingText: { flex: 1 },
  title: { color: '#202d45', fontSize: 16, fontWeight: '800' },
  subtitle: { color: '#8793a6', fontSize: 10, lineHeight: 15, marginTop: 5 },
  refresh: { minWidth: 42, minHeight: 42, alignItems: 'center', justifyContent: 'center', borderRadius: 9, backgroundColor: '#eef2ff' },
  connection: { minHeight: 38, flexDirection: 'row', alignItems: 'center', gap: 7, marginTop: 10, paddingHorizontal: 9, borderRadius: 8, backgroundColor: '#f7f8fb' },
  dot: { width: 7, height: 7, borderRadius: 5 },
  onlineDot: { backgroundColor: '#39b778' },
  offlineDot: { backgroundColor: '#d09b43' },
  connectionText: { color: '#64728a', fontSize: 9, fontWeight: '600' },
  metrics: { flexDirection: 'row', gap: 7, marginTop: 10 },
  metric: { flex: 1, minHeight: 59, justifyContent: 'center', padding: 8, borderWidth: 1, borderColor: '#e8ecf2', borderRadius: 9 },
  metricLabel: { color: '#8793a6', fontSize: 8 },
  metricValue: { color: '#354158', fontSize: 12, fontWeight: '800', marginTop: 5 },
  error: { flexDirection: 'row', alignItems: 'flex-start', gap: 7, padding: 10, marginTop: 10, borderRadius: 8, backgroundColor: '#fff0ee' },
  errorText: { flex: 1, color: '#ad4b4b', fontSize: 10, lineHeight: 15 },
  success: { color: '#287d55', fontSize: 10, lineHeight: 15, marginTop: 9 },
  createButton: { minHeight: 43, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7, marginTop: 10, borderRadius: 9, backgroundColor: '#365cf5' },
  createText: { color: '#fff', fontSize: 11, fontWeight: '700' },
  form: { padding: 12, marginTop: 10, borderWidth: 1, borderColor: '#e6eaf1', borderRadius: 10, backgroundColor: '#fafbfe' },
  sectionTitle: { color: '#334158', fontSize: 11, fontWeight: '800' },
  field: { marginTop: 10 },
  label: { color: '#56647b', fontSize: 9, fontWeight: '700', marginBottom: 5 },
  input: { minHeight: 41, borderRadius: 8, borderWidth: 1, borderColor: '#dfe4ec', paddingHorizontal: 9, color: '#1b263d', fontSize: 11, backgroundColor: '#fff' },
  readOnlyInput: { color: '#68758b', backgroundColor: '#f6f8fb' },
  customerOption: { minHeight: 38, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 8, borderBottomWidth: 1, borderBottomColor: '#edf0f5' },
  code: { color: '#4563ed', fontSize: 9, fontWeight: '700' },
  customerName: { flex: 1, color: '#354158', fontSize: 10, fontWeight: '600' },
  meta: { color: '#7f8ba0', fontSize: 8, marginTop: 3 },
  selectedCustomer: { color: '#287d55', fontSize: 9, marginTop: 7 },
  formHint: { color: '#8793a6', fontSize: 9, lineHeight: 14, marginTop: 10 },
  actionButton: { minHeight: 41, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7, marginTop: 10, borderRadius: 8, backgroundColor: '#365cf5' },
  actionText: { color: '#fff', fontSize: 10, fontWeight: '700' },
  disabled: { opacity: .5 },
  search: { minHeight: 41, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 9, marginTop: 11, borderWidth: 1, borderColor: '#e1e6ee', borderRadius: 9 },
  searchInput: { flex: 1, color: '#26354c', fontSize: 11, paddingVertical: 7 },
  loading: { minHeight: 95, alignItems: 'center', justifyContent: 'center', gap: 8 },
  loanCard: { paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: '#edf0f5' },
  loanTop: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 },
  loanIdentity: { flex: 1 },
  loanCode: { color: '#354158', fontSize: 11, fontWeight: '800' },
  status: { overflow: 'hidden', paddingHorizontal: 7, paddingVertical: 4, borderRadius: 10, fontSize: 8, fontWeight: '800' },
  activeStatus: { color: '#32835a', backgroundColor: '#eff8f2' },
  pausedStatus: { color: '#a7782f', backgroundColor: '#fff6e6' },
  closedStatus: { color: '#7f8ba0', backgroundColor: '#f0f2f5' },
  amountRow: { flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', gap: 8, marginTop: 10 },
  amountRight: { alignItems: 'flex-end' },
  balance: { color: '#26354c', fontSize: 15, fontWeight: '800', marginTop: 3 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 9 },
  secondaryAction: { minHeight: 37, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5, paddingHorizontal: 8, borderRadius: 8, backgroundColor: '#eef2ff' },
  secondaryText: { color: '#405dec', fontSize: 9, fontWeight: '700' },
  cancelAction: { backgroundColor: '#fff0ee' },
  cancelText: { color: '#ae4f4a', fontSize: 9, fontWeight: '700' },
  subform: { padding: 10, marginTop: 10, borderWidth: 1, borderColor: '#e6eaf1', borderRadius: 9, backgroundColor: '#fafbfe' },
  ledger: { padding: 10, marginTop: 10, borderRadius: 9, backgroundColor: '#f8f9fc' },
  ledgerRow: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8, paddingVertical: 8, borderTopWidth: 1, borderTopColor: '#e9edf3' },
  ledgerCopy: { flex: 1 },
  ledgerTitle: { color: '#46536a', fontSize: 9, fontWeight: '700' },
  ledgerAmount: { fontSize: 9, fontWeight: '800' },
  debit: { color: '#ad4b4b' },
  credit: { color: '#287d55' },
  empty: { minHeight: 130, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12 },
  emptyTitle: { color: '#39465c', fontSize: 12, fontWeight: '700', marginTop: 8 },
});
