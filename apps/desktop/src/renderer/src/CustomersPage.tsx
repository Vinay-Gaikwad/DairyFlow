import { useEffect, useMemo, useState } from 'react';
import { AlertCircle, Plus, Search, Users, X } from 'lucide-react';
import { dairyLocalDate } from '@dairyflow/utils';
import { customerCreateSchema } from '@dairyflow/validation';
import type { DairySession } from '@dairyflow/shared';
import type { LocalCustomerSearchResult } from '@dairyflow/database';
import { supabase } from './supabase.js';

interface CustomerForm {
  customerCode: string;
  name: string;
  mobile: string;
  address: string;
  milkType: string;
  joiningDate: string;
}

const blankForm = (timezone = 'Asia/Kolkata'): CustomerForm => ({ customerCode: '', name: '', mobile: '', address: '', milkType: 'COW', joiningDate: dairyLocalDate(new Date(), timezone) });

export function CustomersPage({ session }: { session: DairySession }) {
  const [rows, setRows] = useState<readonly LocalCustomerSearchResult[]>([]);
  const [query, setQuery] = useState('');
  const [showForm, setShowForm] = useState(false);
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

  const activeCount = useMemo(() => rows.filter((row) => row.active === 1).length, [rows]);

  const save = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError('');
    setSuccess('');
    if (!supabase || !navigator.onLine) {
      setError('Connect to the internet to add a customer to the dairy account.');
      return;
    }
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
    setBusy(true);
    try {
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
        setError(insertError?.code === '23505' ? 'That customer code is already used in this dairy.' : 'The customer could not be added. Check your dairy permissions and connection.');
        return;
      }
      await window.dairyFlow.local.upsertCustomers([{
        id: data.id,
        dairyId: data.dairy_id,
        customerCode: data.customer_code,
        name: data.name,
        mobile: data.mobile,
        address: data.address,
        milkType: data.milk_type,
        joiningDate: data.joining_date,
        active: data.active,
        version: data.version,
        updatedAt: data.updated_at,
      }]);
      await load('');
      setQuery('');
      setForm(blankForm(session.dairyTimezone));
      setShowForm(false);
      setSuccess(`${data.name} was added to this dairy.`);
    } catch {
      setError('The customer was not added. Check the connection and try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="module-page">
      <div className="collection-page-heading">
        <div><div className="eyebrow">DAIRY DIRECTORY</div><h1>Customers</h1><p>Customer records are tenant scoped and available locally for collection lookup.</p></div>
        {canManage && <button className="primary-button" onClick={() => { setShowForm(true); setError(''); }}><Plus size={16} /> Add customer</button>}
      </div>
      {success && <div className="success-banner"><span><Users size={15} /></span>{success}<button onClick={() => setSuccess('')} aria-label="Dismiss"><X size={15} /></button></div>}
      {error && <div className="inline-error" role="alert"><AlertCircle size={15} />{error}</div>}
      {showForm && (
        <div className="module-dialog-scrim" role="dialog" aria-modal="true" aria-label="Add customer">
          <form className="module-dialog" onSubmit={(event) => void save(event)}>
            <div className="module-dialog-heading"><div><h2>Add customer</h2><p>Codes must be unique inside {session.dairyName}.</p></div><button type="button" className="icon-button" onClick={() => setShowForm(false)} aria-label="Close"><X size={17} /></button></div>
            <div className="collection-fields customer-form-grid">
              <label className="field-label">Customer code<input required maxLength={32} value={form.customerCode} onChange={(event) => setForm((state) => ({ ...state, customerCode: event.target.value.toUpperCase() }))} placeholder="e.g. 001" /></label>
              <label className="field-label">Name<input required maxLength={120} value={form.name} onChange={(event) => setForm((state) => ({ ...state, name: event.target.value }))} placeholder="Full name" /></label>
              <label className="field-label">Mobile<input inputMode="tel" value={form.mobile} onChange={(event) => setForm((state) => ({ ...state, mobile: event.target.value }))} placeholder="Optional" /></label>
              <label className="field-label">Milk type<select value={form.milkType} onChange={(event) => setForm((state) => ({ ...state, milkType: event.target.value }))}><option value="COW">Cow</option><option value="BUFFALO">Buffalo</option></select></label>
              <label className="field-label full-field">Address<input maxLength={500} value={form.address} onChange={(event) => setForm((state) => ({ ...state, address: event.target.value }))} placeholder="Optional" /></label>
              <label className="field-label">Joining date<input type="date" value={form.joiningDate} onChange={(event) => setForm((state) => ({ ...state, joiningDate: event.target.value }))} /></label>
            </div>
            {error && <div className="collection-message" role="alert"><AlertCircle size={15} />{error}</div>}
            <div className="module-dialog-actions"><button type="button" className="secondary-button" onClick={() => setShowForm(false)}>Cancel</button><button className="primary-button" type="submit" disabled={busy}>{busy ? 'Saving…' : 'Add customer'}</button></div>
          </form>
        </div>
      )}
      <section className="panel module-panel">
        <div className="panel-heading customer-list-heading"><div><h2>Customer list</h2><p>{activeCount} active in this local view</p></div><label className="module-search"><Search size={15} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search customers" aria-label="Search customers" /></label></div>
        {rows.length ? <div className="module-table-wrap"><table className="module-table"><thead><tr><th>Code</th><th>Name</th><th>Mobile</th><th>Milk type</th><th>Status</th></tr></thead><tbody>{rows.map((customer) => <tr key={customer.id}><td className="customer-code-cell">{customer.customer_code}</td><td>{customer.name}</td><td>{customer.mobile ?? '—'}</td><td>{customer.milk_type}</td><td><span className="status-pill good">Active</span></td></tr>)}</tbody></table></div> : <div className="empty-state"><span className="empty-icon"><Users size={21} /></span><strong>{query ? 'No matching customers' : 'No local customers yet'}</strong><p>{query ? 'Try another customer code, name or mobile number.' : 'Connect while online to load the dairy customer list.'}</p></div>}
      </section>
      {!navigator.onLine && canManage && <div className="module-info"><span className="offline-dot" /> Customer changes require a connection so every device receives the same customer code assignment.</div>}
    </section>
  );
}
