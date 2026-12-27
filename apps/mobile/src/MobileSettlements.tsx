import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import DateTimePicker, { type DateTimePickerEvent } from '@react-native-community/datetimepicker';
import { LocalizedText as Text, LocalizedInput as TextInput } from './localization';
import * as Network from 'expo-network';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import { FileText, RefreshCw } from 'lucide-react-native';
import {
  calculateSettlementBalance,
  calculateSettlementPayments,
  sumMoney,
} from '@dairyflow/domain';
import { renderSettlementStatementHtml, type SettlementStatementModel } from '@dairyflow/printing';
import type { DairySession } from '@dairyflow/shared';
import type { LocalCustomerSearchResult } from '@dairyflow/database';
import {
  billingPeriodForDate,
  dairyLocalDate,
  formatDairyDateTime,
  formatInr,
} from '@dairyflow/utils';
import { supabase } from './supabase';
import { getMobileStore } from './mobile-store';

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

const pageSize = 500;

function displayDate(value: string): string {
  return value.split('-').reverse().join('/');
}

export function MobileSettlements({ session }: { session: DairySession }) {
  const today = dairyLocalDate(new Date(), session.dairyTimezone);
  const defaultPeriod = billingPeriodForDate(today);
  const [customStartsOn, setCustomStartsOn] = useState(defaultPeriod.startsOn);
  const [customEndsOn, setCustomEndsOn] = useState(defaultPeriod.endsOn);
  const [customerCodeInput, setCustomerCodeInput] = useState('');
  const [billSearch, setBillSearch] = useState('');
  const [billSearchBy, setBillSearchBy] = useState<'customer' | 'date'>('customer');
  const [billSearchDate, setBillSearchDate] = useState(today);
  const [customers, setCustomers] = useState<readonly LocalCustomerSearchResult[]>([]);
  const [bills, setBills] = useState<readonly BillRow[]>([]);
  const [payments, setPayments] = useState<readonly BillPayment[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [workingBillId, setWorkingBillId] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const customMode = true;
  const canManage = session.role === 'OWNER' || session.role === 'MANAGER';
  const range = useMemo(() => {
    try {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(customStartsOn) || !/^\d{4}-\d{2}-\d{2}$/.test(customEndsOn) || customStartsOn > customEndsOn) return null;
      billingPeriodForDate(customEndsOn);
      if (customMode) {
        billingPeriodForDate(customStartsOn);
        const days = (Date.parse(`${customEndsOn}T00:00:00Z`) - Date.parse(`${customStartsOn}T00:00:00Z`)) / 86_400_000;
        return days <= 9 ? { startsOn: customStartsOn, endsOn: customEndsOn } : null;
      }
      const tenDayPeriod = billingPeriodForDate(customStartsOn);
      return tenDayPeriod.startsOn === customStartsOn && tenDayPeriod.endsOn === customEndsOn ? tenDayPeriod : null;
    } catch {
      return null;
    }
  }, [customEndsOn, customMode, customStartsOn]);
  const selectedCustomer = customers.find((customer) => customer.customer_code === customerCodeInput.trim());
  const customerNumberMatches = customerCodeInput.trim() ? customers.filter((customer) => customer.customer_code.toLocaleLowerCase().includes(customerCodeInput.trim().toLocaleLowerCase())).slice(0, 6) : [];
  const visibleBills = bills.filter((bill) => billSearchBy === 'date' || !billSearch.trim() || (bill.customers?.customer_code ?? '').toLocaleLowerCase().includes(billSearch.trim().toLocaleLowerCase()));

  const selectBillSearchDate = (value: string) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return;
    try {
      setBillSearchDate(value);
    } catch {
      setError('Choose a valid billing date.');
    }
  };

  useEffect(() => {
    const refreshCustomers = () => { try { setCustomers(getMobileStore().listCustomers()); } catch { setCustomers([]); } };
    refreshCustomers();
    return () => undefined;
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    setMessage('');
    try {
      const network = await Network.getNetworkStateAsync().catch(() => null);
      if (billSearchBy === 'customer' && !billSearch.trim() && !range) throw new Error('Choose a valid period of up to ten days.');
      if (!supabase)
        throw new Error('Configure the dairy backend before opening settlement bills.');
      if (!network?.isConnected || network.isInternetReachable === false)
        throw new Error(
          'Settlement bills need a server connection. Your offline collections remain saved on this phone.',
        );
      let periodIds: string[] = [];
      let customerIds: string[] = [];
      if (billSearchBy === 'date') {
        const { data: periods, error: periodError } = await supabase.from('billing_periods').select('id')
          .eq('dairy_id', session.dairyId).lte('starts_on', billSearchDate).gte('ends_on', billSearchDate);
        if (periodError) throw new Error('Unable to search bills for this date.');
        periodIds = (periods ?? []).map((row) => row.id);
      } else if (billSearch.trim()) {
        customerIds = customers.filter((row) => row.active === 1 && row.customer_code.includes(billSearch.trim())).map((row) => row.id);
      } else {
        if (!range) throw new Error('Choose a valid period of up to ten days.');
        const { data: period, error: periodError } = await supabase.from('billing_periods').select('id')
          .eq('dairy_id', session.dairyId).eq('starts_on', range.startsOn).eq('ends_on', range.endsOn).maybeSingle();
        if (periodError) throw new Error('Unable to load this billing period.');
        periodIds = period ? [period.id] : [];
      }
      if ((billSearchBy === 'customer' && billSearch.trim() && !customerIds.length)
        || ((billSearchBy === 'date' || !billSearch.trim()) && !periodIds.length)) {
        setBills([]); setPayments([]); return;
      }

      const nextBills: BillRow[] = [];
      for (let start = 0; ; start += pageSize) {
        const billQuery = supabase
          .from('settlement_bills')
          .select(
            'id, customer_id, period_id, bill_number, state, total_liters, gross_amount, bonus, reductions, loan_recovery, other_adjustment, net_payable, previous_balance, customers(customer_code, name, address, mobile), billing_periods(starts_on, ends_on)',
          )
          .eq('dairy_id', session.dairyId)
          .neq('state', 'VOIDED')
          .order('bill_number');
        const scopedBills = billSearchBy === 'customer' && billSearch.trim()
          ? billQuery.in('customer_id', customerIds)
          : billQuery.in('period_id', periodIds);
        const { data, error: billError } = await scopedBills.range(start, start + pageSize - 1);
        if (billError) throw new Error('Unable to load settlement bills.');
        const page = (data ?? []) as unknown as BillRow[];
        nextBills.push(...page);
        if (page.length < pageSize) break;
      }
      setBills(nextBills);
      const nextPayments: BillPayment[] = [];
      for (let start = 0; start < nextBills.length; start += 100) {
        const ids = nextBills.slice(start, start + 100).map((bill) => bill.id);
        for (let pageStart = 0; ; pageStart += pageSize) {
          const { data, error: paymentError } = await supabase
            .from('payments')
            .select('bill_id, amount, reverses_payment_id')
            .eq('dairy_id', session.dairyId)
            .in('bill_id', ids)
            .order('paid_at', { ascending: true })
            .range(pageStart, pageStart + pageSize - 1);
          if (paymentError) throw new Error('Unable to load settlement payments.');
          const page = (data ?? []).map((row) => ({
            bill_id: row.bill_id,
            amount: String(row.amount),
            reverses_payment_id: row.reverses_payment_id,
          }));
          nextPayments.push(...page);
          if (page.length < pageSize) break;
        }
      }
      setPayments(nextPayments);
    } catch (reason) {
      setBills([]);
      setPayments([]);
      setError(reason instanceof Error ? reason.message : 'Unable to load settlement bills.');
    } finally {
      setLoading(false);
    }
  }, [billSearch, billSearchBy, billSearchDate, customers, range, session.dairyId]);

  useEffect(() => {
    const timer = setTimeout(() => void load(), 220);
    return () => clearTimeout(timer);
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

  const generate = async () => {
    if (!supabase || !range || !canManage) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      if (!selectedCustomer) throw new Error('Select a customer by customer number before generating the bill.');
      const { data, error: rpcError } = await supabase.rpc('generate_customer_settlement_bill', {
        p_dairy_id: session.dairyId,
        p_customer_id: selectedCustomer.id,
        p_starts_on: range.startsOn,
        p_ends_on: range.endsOn,
      });
      if (rpcError)
        throw new Error(rpcError.message || 'Bills could not be generated. Check access and the selected date range.');
      await load();
      setMessage(Number(data ?? 0) ? `Draft bill generated for customer ${selectedCustomer.customer_code}.` : 'No saved collections were found for this customer and period, or the bill is already finalized.');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Bills could not be generated.');
    } finally {
      setBusy(false);
    }
  };

  const finalizeBill = async (bill: BillRow) => {
    if (!supabase) return;
    setWorkingBillId(bill.id); setError(''); setMessage('');
    try {
      const { error: rpcError } = await supabase.rpc('finalize_settlement_bill', { p_dairy_id: session.dairyId, p_bill_id: bill.id });
      if (rpcError) throw new Error(rpcError.message || 'Bill could not be finalized.');
      await load();
      setMessage(`${bill.bill_number} finalized.`);
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Bill could not be finalized.'); }
    finally { setWorkingBillId(''); }
  };

  const markBillPaid = async (bill: BillRow) => {
    if (!supabase || bill.state !== 'FINALIZED') return;
    const amount = dueFor(bill);
    if (amount === '0.00') return;
    setWorkingBillId(bill.id); setError(''); setMessage('');
    try {
      const { error: rpcError } = await supabase.rpc('record_settlement_payment', {
        p_payment_id: crypto.randomUUID(), p_dairy_id: session.dairyId, p_bill_id: bill.id,
        p_customer_id: bill.customer_id, p_idempotency_key: crypto.randomUUID(), p_amount: amount,
        p_mode: 'CASH', p_reference: null, p_paid_at: new Date().toISOString(),
      });
      if (rpcError) throw new Error(rpcError.message || 'Payment could not be recorded.');
      await load();
      setMessage(`${bill.bill_number} marked paid in cash.`);
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Payment could not be recorded.'); }
    finally { setWorkingBillId(''); }
  };

  const makeStatement = async (bill: BillRow): Promise<SettlementStatementModel> => {
    if (!supabase || !range)
      throw new Error('Connect to the dairy backend to prepare this statement.');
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
    const lines = snapshots.map((row) => ({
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
    }));
    const paymentsReceived = paidFor(bill.id);
    return {
      dairyName: session.dairyName,
      dairyCode: session.dairyCode,
      billNumber: bill.bill_number,
      customerCode: bill.customers?.customer_code ?? '',
      customerName: bill.customers?.name ?? '',
      customerAddress: bill.customers?.address ?? null,
      customerMobile: bill.customers?.mobile ?? null,
      startsOn: displayDate(range.startsOn),
      endsOn: displayDate(range.endsOn),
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

  const printStatement = async (bill: BillRow) => {
    setWorkingBillId(bill.id);
    setError('');
    setMessage('');
    try {
      const model = {
        ...(await makeStatement(bill)),
        generatedAt: formatDairyDateTime(new Date(), session.dairyTimezone),
      };
      await Print.printAsync({ html: renderSettlementStatementHtml(model), width: 842, height: 595 });
      setMessage('The Android print dialog is ready. Select a printer or save as PDF.');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'The Marathi bill could not be printed.');
    } finally {
      setWorkingBillId('');
    }
  };

  const shareStatementPdf = async (bill: BillRow) => {
    setWorkingBillId(bill.id);
    setError('');
    setMessage('');
    try {
      if (!(await Sharing.isAvailableAsync()))
        throw new Error('PDF sharing is not available on this device.');
      const model = {
        ...(await makeStatement(bill)),
        generatedAt: formatDairyDateTime(new Date(), session.dairyTimezone),
      };
      const { uri } = await Print.printToFileAsync({ html: renderSettlementStatementHtml(model), width: 842, height: 595 });
      await Sharing.shareAsync(uri, {
        mimeType: 'application/pdf',
        dialogTitle: `Settlement ${bill.bill_number}`,
      });
      setMessage('The Marathi bill PDF was opened in the Android share sheet.');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'The Marathi bill PDF could not be shared.');
    } finally {
      setWorkingBillId('');
    }
  };

  return (
    <View style={styles.panel}>
      <View style={styles.heading}>
        <View style={styles.headingText}>
          <Text style={styles.title}>Payments & bills</Text>
          <Text style={styles.subtitle}>
            {customMode
              ? 'Select the configured custom statement range.'
              : '10-day statements: 1–10, 11–20, or 21–month-end.'}
          </Text>
        </View>
        <Pressable
          accessibilityLabel="Refresh bills"
          disabled={loading}
          onPress={() => void load()}
          style={styles.refresh}
        >
          <RefreshCw color="#425ff0" size={17} />
        </Pressable>
      </View>
      <Text style={styles.fieldLabel}>Select {customMode ? 'statement dates' : 'the 10-day bill period'} · YYYY-MM-DD</Text>
      {canManage ? <View style={styles.dateField}>
        <Text style={styles.fieldLabel}>Customer number</Text>
        <TextInput accessibilityLabel="Search customer number" value={customerCodeInput} onChangeText={setCustomerCodeInput} placeholder="Enter customer number" placeholderTextColor="#aab3c1" style={styles.dateInput} keyboardType="numeric" />
        {customerCodeInput && !selectedCustomer && !customerNumberMatches.length ? <Text style={styles.error}>No customer found with this number.</Text> : selectedCustomer ? <Text style={styles.success}>{selectedCustomer.name} · {selectedCustomer.customer_code}</Text> : null}
        {customerCodeInput && !selectedCustomer ? customerNumberMatches.map((customer) => <Pressable key={customer.id} onPress={() => setCustomerCodeInput(customer.customer_code)} style={styles.customerOption}><Text style={styles.customerCode}>{customer.customer_code}</Text><Text style={styles.customerName}>{customer.name}</Text></Pressable>) : null}
      </View> : null}
      <Text style={styles.range}>
        {range
          ? `${displayDate(range.startsOn)} — ${displayDate(range.endsOn)}`
          : 'Choose a valid date range'}
      </Text>
      <View style={styles.dateFields}>
        <View style={styles.dateField}><Text style={styles.fieldLabel}>From</Text><TextInputNative value={customStartsOn} onChangeText={(value) => {
          setCustomStartsOn(value);
          if (!customMode && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
            try { setCustomEndsOn(billingPeriodForDate(value).endsOn); } catch { /* Keep the typed value visible until corrected. */ }
          }
        }} /></View>
        <View style={styles.dateField}><Text style={styles.fieldLabel}>To</Text><TextInputNative value={customEndsOn} onChangeText={setCustomEndsOn} /></View>
      </View>
      {error ? (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      ) : null}
      {message ? (
        <Text accessibilityLiveRegion="polite" style={styles.success}>
          {message}
        </Text>
      ) : null}
      {loading ? (
        <View style={styles.loading}>
          <ActivityIndicator color="#425ff0" />
          <Text style={styles.subtitle}>Loading server bills…</Text>
        </View>
      ) : (
        <>
          <View style={styles.dateField}>
            <Text style={styles.fieldLabel}>Search generated bills by</Text>
            <View style={styles.searchModes}>
              <Pressable accessibilityRole="button" accessibilityState={{ selected: billSearchBy === 'customer' }} onPress={() => setBillSearchBy('customer')} style={[styles.searchMode, billSearchBy === 'customer' && styles.searchModeSelected]}>
                <Text style={[styles.searchModeText, billSearchBy === 'customer' && styles.searchModeTextSelected]}>Customer number</Text>
              </Pressable>
              <Pressable accessibilityRole="button" accessibilityState={{ selected: billSearchBy === 'date' }} onPress={() => setBillSearchBy('date')} style={[styles.searchMode, billSearchBy === 'date' && styles.searchModeSelected]}>
                <Text style={[styles.searchModeText, billSearchBy === 'date' && styles.searchModeTextSelected]}>Date</Text>
              </Pressable>
            </View>
            {billSearchBy === 'customer' ? (
              <TextInput accessibilityLabel="Search bills by customer number" value={billSearch} onChangeText={setBillSearch} placeholder="Customer number" placeholderTextColor="#aab3c1" style={styles.dateInput} keyboardType="numeric" />
            ) : (
              <TextInputNative value={billSearchDate} onChangeText={selectBillSearchDate} />
            )}
          </View>
          {bills.length === 0 ? (
            <View style={styles.empty}>
              <FileText color="#7f8ba0" size={22} />
              <Text style={styles.emptyTitle}>No bills for this period</Text>
              <Text style={styles.subtitle}>
                {canManage
                  ? 'Generate draft statements from saved collections when connected.'
                  : 'Bills will appear when a manager generates them.'}
              </Text>
            </View>
          ) : !visibleBills.length ? <View style={styles.empty}><Text style={styles.emptyTitle}>{billSearchBy === 'date' ? 'No bills for that date' : 'No bill matches that customer number'}</Text></View> : (
            visibleBills.map((bill) => {
              const isWorking = workingBillId === bill.id;
              return (
                <View key={bill.id} style={styles.billCard}>
                  <View style={styles.billTop}>
                    <View style={styles.billDetails}>
                      <Text style={styles.billNumber}>{bill.bill_number}</Text>
                      <Text style={styles.subtitle}>
                        {bill.customers?.name ?? 'Customer'} ·{' '}
                        {bill.customers?.customer_code ?? bill.customer_id}
                      </Text>
                    </View>
                    <Text
                      style={[
                        styles.state,
                        bill.state === 'FINALIZED'
                          ? styles.finalState
                          : bill.state === 'VOIDED'
                            ? styles.voidState
                            : styles.draftState,
                      ]}
                    >
                      {bill.state}
                    </Text>
                  </View>
                  <View style={styles.billAmounts}>
                    <Text style={styles.amountLabel}>
                      Payable {formatInr(sumMoney([bill.net_payable, bill.previous_balance]))}
                    </Text>
                    <Text style={styles.amountDue}>Due {formatInr(dueFor(bill))}</Text>
                  </View>
                  <Text style={styles.subtitle}>
                    {bill.total_liters} L · {formatInr(paidFor(bill.id))} received
                  </Text>
                  <View style={styles.actions}>
                    <Pressable
                      disabled={busy || Boolean(workingBillId)}
                      onPress={() => void printStatement(bill)}
                      style={[styles.action, (busy || Boolean(workingBillId)) && styles.disabled]}
                    >
                      <Text style={styles.actionText}>{isWorking ? 'Preparing…' : 'Preview / Print'}</Text>
                    </Pressable>
                    <Pressable
                      disabled={busy || Boolean(workingBillId)}
                      onPress={() => void shareStatementPdf(bill)}
                      style={[styles.action, (busy || Boolean(workingBillId)) && styles.disabled]}
                    >
                      <Text style={styles.actionText}>Share / save PDF</Text>
                    </Pressable>
                    {canManage && bill.state === 'DRAFT' ? <Pressable disabled={busy || Boolean(workingBillId)} onPress={() => void finalizeBill(bill)} style={[styles.action, (busy || Boolean(workingBillId)) && styles.disabled]}><Text style={styles.actionText}>Finalize</Text></Pressable> : null}
                    {canManage && bill.state === 'FINALIZED' && dueFor(bill) !== '0.00' ? <Pressable disabled={busy || Boolean(workingBillId)} onPress={() => void markBillPaid(bill)} style={[styles.action, (busy || Boolean(workingBillId)) && styles.disabled]}><Text style={styles.actionText}>Mark paid</Text></Pressable> : null}
                  </View>
                </View>
              );
            })
          )}
          {canManage && (
            <Pressable
              disabled={busy || !range || !selectedCustomer}
              onPress={() => void generate()}
              style={[styles.generate, (busy || !range || !selectedCustomer) && styles.disabled]}
            >
              <Text style={styles.generateText}>
                {busy ? 'Generating…' : 'Generate bill'}
              </Text>
            </Pressable>
          )}
        </>
      )}
    </View>
  );
}

function TextInputNative({
  value,
  onChangeText,
}: {
  value: string;
  onChangeText: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Pressable accessibilityRole="button" accessibilityLabel={`Select date ${value}`} onPress={() => setOpen(true)} style={styles.dateInput}>
        <Text style={styles.dateValue}>{displayDate(value)}</Text>
      </Pressable>
      {open ? (
        <DateTimePicker
          value={parseDateInput(value)}
          mode="date"
          display="default"
          onChange={(event: DateTimePickerEvent, selectedDate?: Date) => {
            setOpen(false);
            if (event.type === 'set' && selectedDate) onChangeText(formatDateInput(selectedDate));
          }}
        />
      ) : null}
    </>
  );
}

function parseDateInput(value: string): Date {
  const [year, month, day] = value.split('-').map(Number);
  if (!year || !month || !day) return new Date();
  return new Date(year, month - 1, day, 12, 0, 0, 0);
}

function formatDateInput(value: Date): string {
  const year = value.getFullYear();
  const month = String(value.getMonth() + 1).padStart(2, '0');
  const day = String(value.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

const styles = StyleSheet.create({
  panel: {
    padding: 15,
    borderRadius: 13,
    borderWidth: 1,
    borderColor: '#e8ecf2',
    backgroundColor: '#fff',
  },
  heading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 9 },
  headingText: { flex: 1 },
  title: { color: '#202d45', fontSize: 16, fontWeight: '800' },
  subtitle: { color: '#8793a6', fontSize: 10, lineHeight: 15, marginTop: 5 },
  refresh: {
    minWidth: 40,
    minHeight: 40,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 9,
    backgroundColor: '#eef2ff',
  },
  fieldLabel: { color: '#56647b', fontSize: 10, fontWeight: '700', marginTop: 13 },
  range: { color: '#2e3e58', fontSize: 13, fontWeight: '700', marginTop: 5 },
  dateFields: { flexDirection: 'row', gap: 8 },
  dateField: { flex: 1 },
  searchModes: { flexDirection: 'row', gap: 7, marginTop: 6 },
  searchMode: { minHeight: 34, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 11, borderWidth: 1, borderColor: '#dfe5ee', borderRadius: 8, backgroundColor: '#fff' },
  searchModeSelected: { borderColor: '#425ff0', backgroundColor: '#f0f3ff' },
  searchModeText: { color: '#67758b', fontSize: 10, fontWeight: '600' },
  searchModeTextSelected: { color: '#365cf5' },
  dateValue: { color: '#354158', fontSize: 12 },
  customerOption: { minHeight: 38, flexDirection: 'row', alignItems: 'center', gap: 9, paddingHorizontal: 9, marginTop: 3, borderRadius: 7, backgroundColor: '#f5f7fb' },
  customerCode: { color: '#4563ed', fontSize: 10, fontWeight: '700' },
  customerName: { flex: 1, color: '#354158', fontSize: 10 },
  dateInput: {
    height: 42,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: '#dfe4ec',
    paddingHorizontal: 10,
    marginTop: 6,
    color: '#1b263d',
    fontSize: 12,
    backgroundColor: '#fff',
  },
  error: { color: '#ad4b4b', fontSize: 11, lineHeight: 16, marginTop: 12 },
  success: { color: '#287d55', fontSize: 11, lineHeight: 16, marginTop: 12 },
  loading: { minHeight: 100, alignItems: 'center', justifyContent: 'center', gap: 8 },
  empty: { minHeight: 145, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12 },
  emptyTitle: { color: '#39465c', fontSize: 12, fontWeight: '700', marginTop: 8 },
  billCard: { paddingVertical: 13, borderTopWidth: 1, borderTopColor: '#edf0f5' },
  billTop: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 8,
  },
  billDetails: { flex: 1 },
  billNumber: { color: '#354158', fontSize: 12, fontWeight: '800' },
  state: {
    overflow: 'hidden',
    borderRadius: 7,
    paddingHorizontal: 8,
    paddingVertical: 4,
    fontSize: 8,
    fontWeight: '800',
  },
  finalState: { backgroundColor: '#eaf6ef', color: '#32835a' },
  draftState: { backgroundColor: '#fff6e7', color: '#a7782f' },
  voidState: { backgroundColor: '#fff0ee', color: '#a94f46' },
  billAmounts: { flexDirection: 'row', justifyContent: 'space-between', gap: 8, marginTop: 12 },
  amountLabel: { color: '#758198', fontSize: 10 },
  amountDue: { color: '#29364b', fontSize: 11, fontWeight: '800' },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 12 },
  action: {
    minHeight: 42,
    flex: 1,
    minWidth: '46%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderRadius: 9,
    backgroundColor: '#f0f3ff',
  },
  actionText: { color: '#405dec', fontSize: 10, fontWeight: '700' },
  disabled: { opacity: 0.5 },
  generate: {
    minHeight: 46,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 8,
    borderRadius: 9,
    backgroundColor: '#365cf5',
  },
  generateText: { color: '#fff', fontSize: 11, fontWeight: '700' },
});
