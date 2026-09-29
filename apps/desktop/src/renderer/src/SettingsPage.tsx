import { useEffect, useState } from 'react';
import { AlertCircle, Check, LoaderCircle, Save } from 'lucide-react';
import { dairySettingsSchema, type DairySettings } from '@dairyflow/validation';
import type { DairySession } from '@dairyflow/shared';
import { supabase } from './supabase.js';

interface DairySettingsRow {
  name: string; dairy_code: string; owner_name: string | null; mobile: string | null;
  address: string | null; timezone: string; footer_message: string | null; billing_mode: 'TEN_DAY' | 'CUSTOM';
}

const emptySettings: DairySettings = {
  name: '', ownerName: '', mobile: '', address: '', timezone: 'Asia/Kolkata',
  footerMessage: '', billingMode: 'TEN_DAY',
};

export function SettingsPage({ session, onSessionUpdated }: {
  session: DairySession;
  onSessionUpdated: (session: DairySession) => void;
}) {
  const [form, setForm] = useState<DairySettings>(emptySettings);
  const [dairyCode, setDairyCode] = useState(session.dairyCode);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  useEffect(() => {
    let active = true;
    void (async () => {
      if (!supabase || !navigator.onLine) {
        if (active) { setError('Connect to the dairy backend to view or change shared settings.'); setLoading(false); }
        return;
      }
      try {
        const { data, error: queryError } = await supabase.rpc('get_dairy_settings', { p_dairy_id: session.dairyId });
        if (queryError) throw new Error('Dairy settings could not be loaded.');
        const row = (Array.isArray(data) ? data[0] : data) as DairySettingsRow | null;
        if (!row) throw new Error('No active dairy settings were returned.');
        if (active) {
          setDairyCode(row.dairy_code);
          setForm({
            name: row.name, ownerName: row.owner_name ?? '', mobile: row.mobile ?? '',
            address: row.address ?? '', timezone: row.timezone, footerMessage: row.footer_message ?? '',
            billingMode: row.billing_mode,
          });
        }
      } catch (reason) {
        if (active) setError(reason instanceof Error ? reason.message : 'Dairy settings could not be loaded.');
      } finally { if (active) setLoading(false); }
    })();
    return () => { active = false; };
  }, [session.dairyId]);

  const update = (key: keyof DairySettings, value: string) => setForm((current) => ({ ...current, [key]: value }));
  const save = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const parsed = dairySettingsSchema.safeParse(form);
    if (!parsed.success) { setError(parsed.error.issues[0]?.message ?? 'Check the dairy settings.'); return; }
    if (!supabase || !navigator.onLine) { setError('Connect to the dairy backend before saving settings.'); return; }
    setSaving(true); setError(''); setSuccess('');
    try {
      const value = parsed.data;
      const { data, error: saveError } = await supabase.rpc('update_dairy_settings', {
        p_dairy_id: session.dairyId, p_name: value.name, p_owner_name: value.ownerName,
        p_mobile: value.mobile, p_address: value.address, p_timezone: value.timezone,
        p_footer_message: value.footerMessage, p_billing_mode: value.billingMode,
      });
      if (saveError) throw new Error(saveError.message.includes('42501') ? 'Only the dairy owner can change these settings.' : 'Dairy settings could not be saved.');
      const row = (Array.isArray(data) ? data[0] : data) as DairySettingsRow | null;
      if (!row) throw new Error('The server did not confirm the settings update.');
      const nextSession: DairySession = {
        ...session, dairyName: row.name, dairyFooterMessage: row.footer_message ?? undefined,
        dairyTimezone: row.timezone, billingMode: row.billing_mode,
      };
      await window.dairyFlow.activateContext({ ...nextSession, lastVerifiedAt: new Date().toISOString() });
      onSessionUpdated(nextSession);
      setSuccess('Dairy settings saved. Print templates and settlement periods will use the new settings.');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Dairy settings could not be saved.');
    } finally { setSaving(false); }
  };

  return <section className="module-page">
    <div className="collection-page-heading"><div><div className="eyebrow">DAIRY CONFIGURATION</div><h1>Settings</h1><p>Manage the dairy identity, receipt footer, timezone, and billing period mode.</p></div></div>
    {error && <div className="inline-error" role="alert"><AlertCircle size={15} />{error}</div>}
    {success && <div className="success-banner"><span><Check size={15} /></span>{success}</div>}
    {loading ? <div className="collection-loading"><LoaderCircle className="spin" size={18} /> Loading dairy settings…</div> : <form className="panel settings-form" onSubmit={(event) => void save(event)}>
      <div className="panel-heading"><div><h2>Dairy profile</h2><p>Changes are recorded in the dairy audit log.</p></div></div>
      <div className="settings-grid">
        <label className="field-label">Dairy name<input maxLength={120} value={form.name} onChange={(event) => update('name', event.target.value)} required /></label>
        <label className="field-label">Dairy code<input value={dairyCode} readOnly disabled /><small>Code is an immutable tenant identifier.</small></label>
        <label className="field-label">Owner / contact name<input maxLength={120} value={form.ownerName} onChange={(event) => update('ownerName', event.target.value)} /></label>
        <label className="field-label">Dairy mobile<input maxLength={32} value={form.mobile} onChange={(event) => update('mobile', event.target.value)} /></label>
        <label className="field-label">Timezone<input maxLength={64} value={form.timezone} onChange={(event) => update('timezone', event.target.value)} placeholder="Asia/Kolkata" required /><small>Use an IANA name such as Asia/Kolkata.</small></label>
        <label className="field-label">Receipt footer<input maxLength={120} value={form.footerMessage} onChange={(event) => update('footerMessage', event.target.value)} placeholder="Thank you" /></label>
        <label className="field-label full-field">Address<textarea maxLength={500} rows={3} value={form.address} onChange={(event) => update('address', event.target.value)} /></label>
      </div>
      <div className="settings-section"><h2>Settlement periods</h2><p>Standard periods are 1–10, 11–20, and 21–month end. Custom mode lets a manager choose exact dates when generating a bill.</p>
        <label className="field-label settings-select-label">Billing mode<select value={form.billingMode} onChange={(event) => update('billingMode', event.target.value)}><option value="TEN_DAY">Standard 10-day periods</option><option value="CUSTOM">Custom date ranges</option></select></label>
        {form.billingMode === 'CUSTOM' && <div className="module-info"><span className="online-dot" /> Custom settlement ranges can cover up to 366 days and cannot overlap a previous period.</div>}
      </div>
      <div className="module-dialog-actions"><button className="primary-button" type="submit" disabled={saving || loading || !navigator.onLine}>{saving ? <LoaderCircle className="spin" size={15} /> : <Save size={15} />}{saving ? 'Saving…' : 'Save settings'}</button></div>
    </form>}
  </section>;
}
