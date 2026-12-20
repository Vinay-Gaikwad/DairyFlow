import { useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { AlertCircle, Pencil, Plus, Search, Trash2, Users, X } from 'lucide-react';
import { dairyLocalDate } from '@dairyflow/utils';
import { customerCreateSchema, nextCustomerCode } from '@dairyflow/validation';
import type { DairySession } from '@dairyflow/shared';
import type { LocalCustomerSearchResult } from '@dairyflow/database';
import { supabase } from './supabase.js';

interface CustomerForm {
  customerCode: string;
  name: string;
  mobile: string;
  address: string;
  milkType: 'COW' | 'BUFFALO';
  joiningDate: string;
}

interface RemoteCustomerRow {
  id: string;
  dairy_id: string;
  customer_code: string;
  name: string;
  mobile: string | null;
  address: string | null;
  milk_type: string;
  milk_types: string[] | null;
  joining_date: string;
  active: boolean;
  version: number;
  updated_at: string;
}

const blankForm = (timezone = 'Asia/Kolkata'): CustomerForm => ({ customerCode: '', name: '', mobile: '', address: '', milkType: 'COW', joiningDate: dairyLocalDate(new Date(), timezone) });

function milkTypesOf(customer: Pick<LocalCustomerSearchResult, 'milk_type' | 'milk_types_json'>): string[] {
  try {
    const value: unknown = JSON.parse(customer.milk_types_json);
    if (Array.isArray(value) && value.every((item) => typeof item === 'string')) return value;
  } catch { /* legacy single-type cache */ }
  return [customer.milk_type];
}

export function CustomersPage({ session }: { session: DairySession }) {
  const queryClient = useQueryClient();
  const [rows, setRows] = useState<readonly LocalCustomerSearchResult[]>([]);
  const [allCodes, setAllCodes] = useState<string[]>([]);
  const [query, setQuery] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<LocalCustomerSearchResult | null>(null);
  const [form, setForm] = useState<CustomerForm>(() => blankForm(session.dairyTimezone));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const canManage = session.role === 'OWNER' || session.role === 'MANAGER';

  const load = async (search = query) => {
    const customers = search.trim()
      ? await window.dairyFlow.local.searchCustomers(search, 100)
      : await window.dairyFlow.local.listCustomers();
    setRows(customers);
  };

  useEffect(() => { void load().catch(() => setError('Unable to read the local customer list.')); }, []);
  useEffect(() => {
    const timer = window.setTimeout(() => { void load(query).catch(() => setError('Unable to search local customers.')); }, 180);
    return () => window.clearTimeout(timer);
  }, [query]);
  useEffect(() => {
    const refreshAfterSync = () => { void load(query).catch(() => setError('Unable to refresh the customer list.')); };
    window.addEventListener('dairyflow:reference-data-refreshed', refreshAfterSync);
    return () => window.removeEventListener('dairyflow:reference-data-refreshed', refreshAfterSync);
  }, [query]);

  const activeCount = useMemo(() => rows.filter((row) => row.active === 1).length, [rows]);

  const openNew = async () => {
    setError(''); setSuccess(''); setEditing(null);
    const localRows = await window.dairyFlow.local.listCustomers().catch(() => rows);
    let codes = localRows.map((customer) => customer.customer_code);
    if (supabase && navigator.onLine) {
      const { data } = await supabase.from('customers').select('customer_code').eq('dairy_id', session.dairyId);
      if (data) codes = data.map((customer) => customer.customer_code);
    }
    setAllCodes(codes);
    setForm({ ...blankForm(session.dairyTimezone), customerCode: nextCustomerCode(codes, 'COW') ?? '' });
    setShowForm(true);
  };

  const openEdit = async (customer: LocalCustomerSearchResult) => {
    if (!supabase || !navigator.onLine) { setError('Connect to the internet to edit customer details.'); return; }
    setBusy(true); setError(''); setSuccess('');
    try {
      const { data, error: fetchError } = await supabase.from('customers')
        .select('id, dairy_id, customer_code, name, mobile, address, milk_type, milk_types, joining_date, active, version, updated_at')
        .eq('dairy_id', session.dairyId).eq('id', customer.id).maybeSingle();
      if (fetchError || !data) throw new Error('Customer details could not be loaded for editing.');
      const remote = data as unknown as RemoteCustomerRow;
      setEditing(customer);
      setForm({
        customerCode: remote.customer_code,
        name: remote.name,
        mobile: remote.mobile ?? '',
        address: remote.address ?? '',
        milkType: remote.milk_type === 'BUFFALO' ? 'BUFFALO' : 'COW',
        joiningDate: remote.joining_date,
      });
      setShowForm(true);
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Customer could not be opened.'); }
    finally { setBusy(false); }
  };

  const save = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault(); setError(''); setSuccess('');
    if (!supabase || !navigator.onLine) { setError('Connect to the internet to save a customer to the dairy account.'); return; }
    const parsed = customerCreateSchema.safeParse({
      customerCode: form.customerCode, name: form.name,
      mobile: form.mobile.trim() || null, address: form.address.trim() || null,
      milkType: form.milkType, joiningDate: form.joiningDate,
    });
    if (!parsed.success) { setError(parsed.error.issues[0]?.message ?? 'Check the customer details.'); return; }
    setBusy(true);
    try {
      const values = {
        customer_code: parsed.data.customerCode,
        name: parsed.data.name,
        mobile: parsed.data.mobile,
        address: parsed.data.address,
        milk_type: parsed.data.milkType,
        milk_types: [parsed.data.milkType],
        joining_date: parsed.data.joiningDate,
        active: true,
        updated_at: new Date().toISOString(),
        ...(editing ? { version: editing.version + 1 } : { version: 1, dairy_id: session.dairyId, created_by: session.userId }),
      };
      const queryResult = editing
        ? await supabase.from('customers').update(values).eq('dairy_id', session.dairyId).eq('id', editing.id).is('archived_at', null)
          .select('id, dairy_id, customer_code, name, mobile, address, milk_type, milk_types, joining_date, active, version, updated_at').maybeSingle()
        : await supabase.from('customers').insert(values)
          .select('id, dairy_id, customer_code, name, mobile, address, milk_type, milk_types, joining_date, active, version, updated_at').single();
      const { data, error: saveError } = queryResult;
      if (saveError || !data) {
        setError(saveError?.code === '23505' ? 'That customer code is already used in this dairy.' : 'The customer could not be saved. Check your dairy permissions and connection.');
        return;
      }
      const remote = data as unknown as RemoteCustomerRow;
      await window.dairyFlow.local.upsertCustomers([{
        id: remote.id, dairyId: remote.dairy_id, customerCode: remote.customer_code,
        name: remote.name, mobile: remote.mobile, address: remote.address,
        milkType: remote.milk_type, milkTypes: remote.milk_types?.length ? remote.milk_types : [remote.milk_type],
        joiningDate: remote.joining_date, active: remote.active, version: remote.version, updatedAt: remote.updated_at,
      }]);
      await queryClient.invalidateQueries({ queryKey: ['dashboard', session.dairyId] });
      await load(''); setQuery('');
      setForm(blankForm(session.dairyTimezone)); setShowForm(false); setEditing(null);
      setSuccess(`${remote.name} was ${editing ? 'updated' : 'added'} to this dairy.`);
      window.dispatchEvent(new Event('dairyflow:reference-data-refreshed'));
      window.dispatchEvent(new Event('dairyflow:data-changed'));
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'The customer was not saved. Check the connection and try again.'); }
    finally { setBusy(false); }
  };

  const archive = async (customer: LocalCustomerSearchResult) => {
    if (!supabase || !navigator.onLine) { setError('Connect to the internet to remove a customer.'); return; }
    if (!window.confirm(`Remove ${customer.customer_code} · ${customer.name} from the active customer list? Past collections and bills will be kept.`)) return;
    setBusy(true); setError(''); setSuccess('');
    try {
      const { data, error: archiveError } = await supabase.from('customers')
        .update({ active: false, archived_at: new Date().toISOString(), updated_at: new Date().toISOString(), version: customer.version + 1 })
        .eq('dairy_id', session.dairyId).eq('id', customer.id).is('archived_at', null)
        .select('id, dairy_id, customer_code, name, mobile, address, milk_type, milk_types, joining_date, active, version, updated_at').maybeSingle();
      if (archiveError || !data) throw new Error('This customer could not be removed. Refresh the customer list and try again.');
      const remote = data as unknown as RemoteCustomerRow;
      await window.dairyFlow.local.upsertCustomers([{
        id: remote.id, dairyId: remote.dairy_id, customerCode: remote.customer_code,
        name: remote.name, mobile: remote.mobile, address: remote.address, milkType: remote.milk_type,
        milkTypes: remote.milk_types?.length ? remote.milk_types : [remote.milk_type], joiningDate: remote.joining_date,
        active: false, version: remote.version, updatedAt: remote.updated_at,
      }]);
      await load(query); setSuccess(`${remote.customer_code} · ${remote.name} was removed from active customers.`);
      window.dispatchEvent(new Event('dairyflow:reference-data-refreshed'));
      window.dispatchEvent(new Event('dairyflow:data-changed'));
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Customer could not be removed.'); }
    finally { setBusy(false); }
  };

  const chooseMilkType = (milkType: 'COW' | 'BUFFALO') => setForm((state) => {
    const range = milkType === 'COW' ? { start: 1, end: 499 } : { start: 500, end: 1000 };
    const number = Number(state.customerCode);
    const customerCode = number >= range.start && number <= range.end
      ? state.customerCode
      : nextCustomerCode(allCodes, milkType) ?? '';
    return { ...state, milkType, customerCode };
  });

  return (
    <section className="module-page">
      <div className="collection-page-heading">
        <div><div className="eyebrow">DAIRY DIRECTORY</div><h1>Customers</h1><p>Customer records are tenant scoped and available locally for collection lookup.</p></div>
        {canManage && <button className="primary-button" onClick={() => void openNew()}><Plus size={16} /> Add customer</button>}
      </div>
      {success && <div className="success-banner"><span><Users size={15} /></span>{success}<button onClick={() => setSuccess('')} aria-label="Dismiss"><X size={15} /></button></div>}
      {error && !showForm && <div className="inline-error" role="alert"><AlertCircle size={15} />{error}</div>}
      {showForm && <div className="module-dialog-scrim" role="dialog" aria-modal="true" aria-label={editing ? 'Edit customer' : 'Add customer'}>
        <form className="module-dialog customer-edit-dialog" onSubmit={(event) => void save(event)}>
          <div className="module-dialog-heading"><div><h2>{editing ? 'Edit customer' : 'Add customer'}</h2><p>Codes must be unique inside {session.dairyName}.</p></div><button type="button" className="icon-button" onClick={() => { setShowForm(false); setEditing(null); setError(''); }} aria-label="Close"><X size={17} /></button></div>
          <div className="collection-fields customer-form-grid">
            <label className="field-label">Customer code<input required maxLength={32} value={form.customerCode} onChange={(event) => setForm((state) => ({ ...state, customerCode: event.target.value.toUpperCase() }))} placeholder="e.g. 1" /></label>
            <label className="field-label">Name<input required maxLength={120} value={form.name} onChange={(event) => setForm((state) => ({ ...state, name: event.target.value }))} placeholder="Full name" /></label>
            <label className="field-label">Mobile<input inputMode="tel" value={form.mobile} onChange={(event) => setForm((state) => ({ ...state, mobile: event.target.value }))} placeholder="Optional" /></label>
            <fieldset className="milk-type-options"><legend>Animal type · one per customer</legend><label><input type="radio" name="customer-milk-type" checked={form.milkType === 'COW'} onChange={() => chooseMilkType('COW')} /> Cow · numbers 1–499</label><label><input type="radio" name="customer-milk-type" checked={form.milkType === 'BUFFALO'} onChange={() => chooseMilkType('BUFFALO')} /> Buffalo · numbers 500–1000</label></fieldset>
            <label className="field-label full-field">Address<input maxLength={500} value={form.address} onChange={(event) => setForm((state) => ({ ...state, address: event.target.value }))} placeholder="Optional" /></label>
            <label className="field-label">Joining date<input type="date" value={form.joiningDate} onChange={(event) => setForm((state) => ({ ...state, joiningDate: event.target.value }))} /></label>
          </div>
          {error && <div className="collection-message" role="alert"><AlertCircle size={15} />{error}</div>}
          <div className="module-dialog-actions"><button type="button" className="secondary-button" onClick={() => { setShowForm(false); setEditing(null); setError(''); }}>Cancel</button><button className="primary-button" type="submit" disabled={busy}>{busy ? 'Saving…' : editing ? 'Save changes' : 'Add customer'}</button></div>
        </form>
      </div>}
      <section className="panel module-panel">
        <div className="panel-heading customer-list-heading"><div><h2>Customer list</h2><p>{activeCount} active in this local view</p></div><label className="module-search"><Search size={15} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search customers" aria-label="Search customers" /></label></div>
        {rows.length ? <div className="module-table-wrap"><table className="module-table"><thead><tr><th>Code</th><th>Name</th><th>Mobile</th><th>Milk type</th><th>Status</th>{canManage && <th>Actions</th>}</tr></thead><tbody>{rows.map((customer) => <tr key={customer.id}><td className="customer-code-cell">{customer.customer_code}</td><td>{customer.name}</td><td>{customer.mobile ?? '—'}</td><td>{milkTypesOf(customer).map((type) => type === 'COW' ? 'Cow' : type === 'BUFFALO' ? 'Buffalo' : type).join(' + ')}</td><td><span className={`status-pill ${customer.active === 1 ? 'good' : 'bad'}`}>{customer.active === 1 ? 'Active' : 'Inactive'}</span></td>{canManage && <td><div className="customer-row-actions"><button className="secondary-button" disabled={busy || !navigator.onLine} onClick={() => void openEdit(customer)}><Pencil size={13} /> Edit</button><button className="danger-button" disabled={busy || !navigator.onLine} onClick={() => void archive(customer)}><Trash2 size={13} /> Delete</button></div></td>}</tr>)}</tbody></table></div> : <div className="empty-state"><span className="empty-icon"><Users size={21} /></span><strong>{query ? 'No matching customers' : 'No local customers yet'}</strong><p>{query ? 'Try another customer code, name or mobile number.' : 'Connect while online to load the dairy customer list.'}</p></div>}
      </section>
      {!navigator.onLine && canManage && <div className="module-info"><span className="offline-dot" /> Customer changes require a connection so every device receives the same customer code assignment.</div>}
    </section>
  );
}
