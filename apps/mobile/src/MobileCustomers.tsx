import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import * as Network from 'expo-network';
import { AlertCircle, Plus, RefreshCw, Search, Users, X } from 'lucide-react-native';
import type { LocalCustomerSearchResult } from '@dairyflow/database/local-store';
import type { DairySession } from '@dairyflow/shared';
import { dairyLocalDate } from '@dairyflow/utils';
import { customerCreateSchema } from '@dairyflow/validation';
import { getMobileStore } from './mobile-store';
import { supabase } from './supabase';

interface CustomerForm {
  customerCode: string;
  name: string;
  mobile: string;
  address: string;
  milkType: 'COW' | 'BUFFALO';
  joiningDate: string;
}

const blankForm = (timezone: string): CustomerForm => ({
  customerCode: '', name: '', mobile: '', address: '', milkType: 'COW',
  joiningDate: dairyLocalDate(new Date(), timezone),
});

export function MobileCustomers({ session }: { session: DairySession }) {
  const [customers, setCustomers] = useState<readonly LocalCustomerSearchResult[]>([]);
  const [query, setQuery] = useState('');
  const timezone = session.dairyTimezone ?? 'Asia/Kolkata';
  const [form, setForm] = useState<CustomerForm>(() => blankForm(timezone));
  const [showForm, setShowForm] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [online, setOnline] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const loadLocal = useCallback((search: string) => {
    const store = getMobileStore();
    setCustomers(search.trim() ? store.searchCustomers(search, 100) : store.listCustomers(500));
  }, []);

  useEffect(() => {
    try { loadLocal(''); setError(''); }
    catch { setError('Unable to read the customer cache on this phone.'); }
    finally { setLoading(false); }
  }, [loadLocal]);

  const refresh = async () => {
    setRefreshing(true); setError(''); setMessage('');
    try {
      const network = await Network.getNetworkStateAsync().catch(() => null);
      const connected = Boolean(network?.isConnected && network.isInternetReachable !== false);
      setOnline(connected);
      if (!connected) {
        loadLocal(query);
        setMessage('Showing customers cached on this phone. Connect to refresh the dairy list.');
        return;
      }
      if (!supabase) throw new Error('Configure the dairy backend before refreshing customers.');
      const pageSize = 500;
      for (let start = 0; ; start += pageSize) {
        const { data, error: fetchError } = await supabase.from('customers')
          .select('id, dairy_id, customer_code, name, mobile, address, milk_type, joining_date, active, version, updated_at')
          .eq('dairy_id', session.dairyId).order('id').range(start, start + pageSize - 1);
        if (fetchError) throw new Error('Unable to refresh the dairy customer list.');
        const rows = data ?? [];
        getMobileStore().upsertCustomers(rows.map((row) => ({
          id: row.id, dairyId: row.dairy_id, customerCode: row.customer_code, name: row.name,
          mobile: row.mobile, address: row.address, milkType: row.milk_type,
          joiningDate: row.joining_date, active: row.active, version: row.version, updatedAt: row.updated_at,
        })));
        if (rows.length < pageSize) break;
      }
      loadLocal(query);
      setMessage('Customer list refreshed from the dairy account.');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to refresh customers.');
      try { loadLocal(query); } catch { /* Keep the server error visible if the cache is unavailable too. */ }
    } finally { setRefreshing(false); }
  };

  useEffect(() => {
    const timer = setTimeout(() => {
      try { loadLocal(query); setError(''); }
      catch { setError('Unable to search cached customers.'); }
    }, 140);
    return () => clearTimeout(timer);
  }, [loadLocal, query]);

  useEffect(() => {
    let active = true;
    const readNetwork = async () => {
      const network = await Network.getNetworkStateAsync().catch(() => null);
      if (active) setOnline(Boolean(network?.isConnected && network.isInternetReachable !== false));
    };
    void readNetwork();
    const timer = setInterval(() => void readNetwork(), 15_000);
    return () => { active = false; clearInterval(timer); };
  }, []);

  const save = async () => {
    setError(''); setMessage('');
    const parsed = customerCreateSchema.safeParse({
      customerCode: form.customerCode,
      name: form.name,
      mobile: form.mobile.trim() || null,
      address: form.address.trim() || null,
      milkType: form.milkType,
      joiningDate: form.joiningDate,
    });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Check the customer details.');
      return;
    }
    setSaving(true);
    let committed = false;
    try {
      const network = await Network.getNetworkStateAsync().catch(() => null);
      const connected = Boolean(network?.isConnected && network.isInternetReachable !== false);
      setOnline(connected);
      if (!connected) throw new Error('Connect to the internet to add a customer to the dairy account.');
      if (!supabase) throw new Error('Configure the dairy backend before adding customers.');
      const { data, error: insertError } = await supabase.from('customers').insert({
        dairy_id: session.dairyId,
        customer_code: parsed.data.customerCode,
        name: parsed.data.name,
        mobile: parsed.data.mobile,
        address: parsed.data.address,
        milk_type: parsed.data.milkType,
        joining_date: parsed.data.joiningDate,
        active: true,
        created_by: session.userId,
      }).select('id, dairy_id, customer_code, name, mobile, address, milk_type, joining_date, active, version, updated_at').single();
      if (insertError || !data) {
        throw new Error(insertError?.code === '23505'
          ? 'That customer code is already used in this dairy.'
          : 'The customer could not be added. Check your dairy permissions and connection.');
      }
      committed = true;
      getMobileStore().upsertCustomers([{
        id: data.id, dairyId: data.dairy_id, customerCode: data.customer_code, name: data.name,
        mobile: data.mobile, address: data.address, milkType: data.milk_type,
        joiningDate: data.joining_date, active: data.active, version: data.version, updatedAt: data.updated_at,
      }]);
      setQuery('');
      loadLocal('');
      setForm(blankForm(timezone));
      setShowForm(false);
      setMessage(`${data.name} was added to ${session.dairyName}.`);
    } catch (reason) {
      setError(committed
        ? 'The customer was added to the server, but this phone could not update its cache. Refresh the list when connected.'
        : reason instanceof Error ? reason.message : 'The customer was not added. Check the connection and try again.');
    } finally { setSaving(false); }
  };

  const canManage = session.role === 'OWNER' || session.role === 'MANAGER';
  return <View style={styles.panel}>
    <View style={styles.heading}>
      <View style={styles.headingText}><Text style={styles.title}>Customers</Text><Text style={styles.subtitle}>Tenant-scoped directory · cached customers stay searchable offline.</Text></View>
      <Pressable accessibilityLabel="Refresh customer list" disabled={loading || refreshing} onPress={() => void refresh()} style={styles.iconButton}><RefreshCw color="#425ff0" size={17} /></Pressable>
    </View>
    <View style={styles.connection}><View style={[styles.dot, online ? styles.onlineDot : styles.offlineDot]} /><Text style={styles.connectionText}>{online ? 'Connected' : 'Offline · using this phone’s cache'}</Text></View>
    <View style={styles.search}><Search color="#8793a6" size={16} /><TextInput accessibilityLabel="Search customers" value={query} onChangeText={setQuery} placeholder="Code, name or mobile" placeholderTextColor="#aab3c1" style={styles.searchInput} /></View>
    {error ? <View style={styles.error}><AlertCircle color="#ad4b4b" size={16} /><Text accessibilityRole="alert" style={styles.errorText}>{error}</Text></View> : null}
    {message ? <Text accessibilityLiveRegion="polite" style={styles.success}>{message}</Text> : null}
    {canManage ? <Pressable onPress={() => { setError(''); setMessage(''); setShowForm((value) => !value); }} style={styles.addButton}><Plus color="#fff" size={16} /><Text style={styles.addButtonText}>{showForm ? 'Close customer form' : 'Add customer'}</Text></Pressable> : null}
    {showForm && canManage ? <View style={styles.form}>
      <View style={styles.formHeading}><Text style={styles.sectionTitle}>New customer</Text><Pressable accessibilityLabel="Close customer form" onPress={() => setShowForm(false)}><X color="#8793a6" size={18} /></Pressable></View>
      <Field label="Customer code" value={form.customerCode} onChangeText={(value) => setForm((state) => ({ ...state, customerCode: value.toUpperCase() }))} placeholder="e.g. 001" autoCapitalize="characters" />
      <Field label="Name" value={form.name} onChangeText={(value) => setForm((state) => ({ ...state, name: value }))} placeholder="Full name" />
      <Field label="Mobile · optional" value={form.mobile} onChangeText={(value) => setForm((state) => ({ ...state, mobile: value }))} placeholder="Phone number" keyboardType="phone-pad" />
      <Text style={styles.label}>Milk type</Text>
      <View style={styles.choiceRow}>{(['COW', 'BUFFALO'] as const).map((type) => <Pressable key={type} accessibilityRole="radio" accessibilityState={{ selected: form.milkType === type }} onPress={() => setForm((state) => ({ ...state, milkType: type }))} style={[styles.choice, form.milkType === type && styles.choiceSelected]}><Text style={[styles.choiceText, form.milkType === type && styles.choiceTextSelected]}>{type === 'COW' ? 'Cow' : 'Buffalo'}</Text></Pressable>)}</View>
      <Field label="Address · optional" value={form.address} onChangeText={(value) => setForm((state) => ({ ...state, address: value }))} placeholder="Village or address" />
      <Field label="Joining date · YYYY-MM-DD" value={form.joiningDate} onChangeText={(value) => setForm((state) => ({ ...state, joiningDate: value }))} placeholder="YYYY-MM-DD" />
      <Text style={styles.formHint}>Customer codes must be unique inside {session.dairyName}. New customers require an internet connection.</Text>
      <Pressable disabled={saving} onPress={() => void save()} style={[styles.saveButton, saving && styles.disabled]}><Text style={styles.saveText}>{saving ? 'Adding customer…' : 'Save customer'}</Text>{saving ? <ActivityIndicator color="#fff" size="small" /> : null}</Pressable>
    </View> : null}
    {loading ? <View style={styles.loading}><ActivityIndicator color="#425ff0" /><Text style={styles.subtitle}>Reading this phone’s customer cache…</Text></View> : customers.length ? <>
      <Text style={styles.count}>{customers.length} customer(s) shown · active local records</Text>
      {customers.map((customer) => <View key={customer.id} style={styles.customerRow}>
        <View style={styles.customerMark}><Users color="#5369d9" size={15} /></View>
        <View style={styles.customerDetails}><Text style={styles.customerName}>{customer.name}</Text><Text style={styles.customerMeta}>{customer.customer_code} · {customer.milk_type}{customer.mobile ? ` · ${customer.mobile}` : ''}</Text></View>
        <View style={styles.activePill}><Text style={styles.activeText}>Active</Text></View>
      </View>)}
    </> : <View style={styles.empty}><Users color="#8793a6" size={22} /><Text style={styles.emptyTitle}>{query ? 'No matching customers' : 'No cached customers'}</Text><Text style={styles.subtitle}>{query ? 'Try another code, name or mobile number.' : 'Refresh while connected to load customers for offline collection lookup.'}</Text></View>}
  </View>;
}

function Field({ label, value, onChangeText, placeholder, keyboardType, autoCapitalize = 'words' }: {
  label: string; value: string; onChangeText: (value: string) => void;
  placeholder: string; keyboardType?: 'default' | 'phone-pad'; autoCapitalize?: 'none' | 'sentences' | 'words' | 'characters';
}) {
  return <View style={styles.field}><Text style={styles.label}>{label}</Text><TextInput accessibilityLabel={label} value={value} onChangeText={onChangeText} placeholder={placeholder} placeholderTextColor="#aab3c1" keyboardType={keyboardType} autoCapitalize={autoCapitalize} autoCorrect={false} maxLength={label === 'Address · optional' ? 500 : label === 'Name' ? 120 : label === 'Customer code' ? 32 : label.startsWith('Mobile') ? 32 : 10} style={styles.input} /></View>;
}

const styles = StyleSheet.create({
  panel: { padding: 15, borderRadius: 13, borderWidth: 1, borderColor: '#e8ecf2', backgroundColor: '#fff' },
  heading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 9 },
  headingText: { flex: 1 },
  title: { color: '#202d45', fontSize: 16, fontWeight: '800' },
  subtitle: { color: '#8793a6', fontSize: 10, lineHeight: 15, marginTop: 5 },
  iconButton: { minWidth: 42, minHeight: 42, alignItems: 'center', justifyContent: 'center', borderRadius: 9, backgroundColor: '#eef2ff' },
  connection: { minHeight: 37, flexDirection: 'row', alignItems: 'center', gap: 7, marginTop: 10, paddingHorizontal: 9, borderRadius: 8, backgroundColor: '#f7f8fb' },
  dot: { width: 7, height: 7, borderRadius: 5 },
  onlineDot: { backgroundColor: '#39b778' },
  offlineDot: { backgroundColor: '#d09b43' },
  connectionText: { color: '#64728a', fontSize: 10, fontWeight: '600' },
  search: { minHeight: 43, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 10, marginTop: 11, borderWidth: 1, borderColor: '#e1e6ee', borderRadius: 9 },
  searchInput: { flex: 1, color: '#26354c', fontSize: 12, paddingVertical: 7 },
  error: { flexDirection: 'row', alignItems: 'flex-start', gap: 7, padding: 10, marginTop: 10, borderRadius: 8, backgroundColor: '#fff0ee' },
  errorText: { flex: 1, color: '#ad4b4b', fontSize: 10, lineHeight: 15 },
  success: { color: '#287d55', fontSize: 10, lineHeight: 15, marginTop: 9 },
  addButton: { minHeight: 43, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7, marginTop: 11, borderRadius: 9, backgroundColor: '#365cf5' },
  addButtonText: { color: '#fff', fontSize: 11, fontWeight: '700' },
  form: { padding: 12, marginTop: 11, borderWidth: 1, borderColor: '#e6eaf1', borderRadius: 10, backgroundColor: '#fafbfe' },
  formHeading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 },
  sectionTitle: { color: '#334158', fontSize: 12, fontWeight: '800' },
  field: { marginTop: 10 },
  label: { color: '#56647b', fontSize: 10, fontWeight: '700', marginBottom: 5 },
  input: { minHeight: 42, borderRadius: 8, borderWidth: 1, borderColor: '#dfe4ec', paddingHorizontal: 10, color: '#1b263d', fontSize: 12, backgroundColor: '#fff' },
  choiceRow: { flexDirection: 'row', gap: 8 },
  choice: { flex: 1, minHeight: 40, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: '#dfe4ec', borderRadius: 8, backgroundColor: '#fff' },
  choiceSelected: { borderColor: '#5369d9', backgroundColor: '#eef2ff' },
  choiceText: { color: '#69768b', fontSize: 11, fontWeight: '600' },
  choiceTextSelected: { color: '#405dec' },
  formHint: { color: '#8793a6', fontSize: 9, lineHeight: 14, marginTop: 10 },
  saveButton: { minHeight: 43, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, marginTop: 11, borderRadius: 8, backgroundColor: '#365cf5' },
  saveText: { color: '#fff', fontSize: 11, fontWeight: '700' },
  disabled: { opacity: .55 },
  loading: { minHeight: 95, alignItems: 'center', justifyContent: 'center', gap: 8 },
  count: { color: '#8793a6', fontSize: 9, marginTop: 12, marginBottom: 3 },
  customerRow: { minHeight: 58, flexDirection: 'row', alignItems: 'center', gap: 9, borderTopWidth: 1, borderTopColor: '#edf0f5' },
  customerMark: { width: 34, height: 34, alignItems: 'center', justifyContent: 'center', borderRadius: 10, backgroundColor: '#eef2ff' },
  customerDetails: { flex: 1 },
  customerName: { color: '#354158', fontSize: 11, fontWeight: '700' },
  customerMeta: { color: '#7f8ba0', fontSize: 9, marginTop: 3 },
  activePill: { paddingHorizontal: 8, paddingVertical: 4, borderRadius: 10, backgroundColor: '#eff8f2' },
  activeText: { color: '#32835a', fontSize: 8, fontWeight: '700' },
  empty: { minHeight: 135, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 14 },
  emptyTitle: { color: '#39465c', fontSize: 12, fontWeight: '700', marginTop: 8 },
});
