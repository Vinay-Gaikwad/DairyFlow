import { useEffect, useMemo, useState } from 'react';
import { AlertCircle, Check, LoaderCircle, Plus, Settings2, X } from 'lucide-react';
import { dairyDateTimeToUtc, dairyLocalDate, dairyLocalTime } from '@dairyflow/utils';
import { parseRateChartEntriesCsv } from '@dairyflow/validation';
import type { RateBasis } from '@dairyflow/types';
import type { DairySession } from '@dairyflow/shared';
import { refreshLocalReferenceData } from './mirror-data.js';
import { supabase } from './supabase.js';

interface RateChartRow {
  id: string;
  name: string;
  milk_type: string;
  basis: RateBasis;
  active: boolean;
}

export function RateChartsPage({ session }: { session: DairySession }) {
  const [charts, setCharts] = useState<readonly RateChartRow[]>([]);
  const [chartId, setChartId] = useState('');
  const [chartName, setChartName] = useState('');
  const [milkType, setMilkType] = useState('COW');
  const [basis, setBasis] = useState<RateBasis>('FAT');
  const [effectiveDate, setEffectiveDate] = useState(() => dairyLocalDate(new Date(), session.dairyTimezone));
  const [effectiveTime, setEffectiveTime] = useState(() => dairyLocalTime(new Date(), session.dairyTimezone));
  const [csv, setCsv] = useState('FAT,RATE\n3.0,30.00\n3.5,33.00\n4.0,36.00');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const canManage = session.role === 'OWNER' || session.role === 'MANAGER';

  const compatibleCharts = useMemo(
    () => charts.filter((chart) => chart.milk_type === milkType && chart.basis === basis),
    [charts, milkType, basis],
  );

  const load = async () => {
    if (!supabase) return;
    const { data, error: queryError } = await supabase.from('rate_charts')
      .select('id, name, milk_type, basis, active')
      .eq('dairy_id', session.dairyId)
      .is('archived_at', null)
      .order('name');
    if (queryError) throw new Error('Unable to load rate charts for this dairy.');
    setCharts((data ?? []) as unknown as RateChartRow[]);
  };

  useEffect(() => { void load().catch((reason: unknown) => setError(reason instanceof Error ? reason.message : 'Unable to load rate charts.')); }, [session.dairyId]);
  useEffect(() => {
    if (chartId && !compatibleCharts.some((chart) => chart.id === chartId)) setChartId('');
  }, [chartId, compatibleCharts]);
  useEffect(() => {
    const header = basis === 'FAT' ? 'FAT,RATE\n3.0,30.00\n3.5,33.00\n4.0,36.00'
      : basis === 'SNF' ? 'SNF,RATE\n8.0,28.00\n8.5,30.00\n9.0,32.00'
        : 'FAT,SNF,RATE\n3.0,8.0,30.00\n3.0,8.5,31.00\n3.5,8.0,32.00\n3.5,8.5,33.00';
    setCsv(header);
  }, [basis]);

  const publish = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError('');
    setSuccess('');
    if (!supabase || !navigator.onLine) {
      setError('Connect to the internet to publish a rate chart for the dairy.');
      return;
    }
    if (!chartId && !chartName.trim()) {
      setError('Enter a name for the new rate chart.');
      return;
    }
    let entries;
    let effectiveFrom: string;
    try {
      entries = parseRateChartEntriesCsv(basis, csv);
      effectiveFrom = dairyDateTimeToUtc(effectiveDate, effectiveTime, session.dairyTimezone);
      if (Date.parse(effectiveFrom) > Date.now()) throw new Error('The effective time cannot be in the future.');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Check the rate chart entries.');
      return;
    }

    setBusy(true);
    try {
      const { data, error: publishError } = await supabase.rpc('publish_rate_chart_version', {
        p_dairy_id: session.dairyId,
        p_chart_id: chartId || null,
        p_chart_name: chartName.trim() || compatibleCharts.find((chart) => chart.id === chartId)?.name || '',
        p_milk_type: milkType,
        p_basis: basis,
        p_effective_from: effectiveFrom,
        p_entries: entries,
      });
      if (publishError) throw new Error(publishError.message || 'The rate chart could not be published.');
      const result = data as { version?: number } | null;
      const publishedVersion = result?.version;
      setSuccess(`Rate chart published${publishedVersion ? ` as version ${publishedVersion}` : ''}. This device is refreshing its offline rate table.`);
      await load();
      await refreshLocalReferenceData(supabase, session);
      setChartId('');
      setChartName('');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'The rate chart could not be published.');
    } finally {
      setBusy(false);
    }
  };

  if (!canManage) return <section className="module-page"><div className="inline-error" role="status">Only dairy owners and managers can manage rate charts.</div></section>;

  return (
    <section className="module-page">
      <div className="collection-page-heading">
        <div><div className="eyebrow">FINANCIAL SETUP</div><h1>Rate charts</h1><p>Publish a versioned milk rate table for offline collection calculations.</p></div>
        <span className={`save-state ${navigator.onLine ? 'network-on' : 'network-off'}`}><span />{navigator.onLine ? 'Online publishing' : 'Offline · view only'}</span>
      </div>
      {success && <div className="success-banner"><span><Check size={15} /></span>{success}<button onClick={() => setSuccess('')} aria-label="Dismiss"><X size={15} /></button></div>}
      {error && <div className="inline-error" role="alert"><AlertCircle size={15} />{error}</div>}

      <section className="panel module-panel rate-chart-list">
        <div className="panel-heading"><div><h2>Published charts</h2><p>Active tables are copied to the encrypted local cache after publication.</p></div><button className="refresh-button" onClick={() => void load().catch((reason: unknown) => setError(reason instanceof Error ? reason.message : 'Unable to refresh charts.'))}><Settings2 size={15} /> Refresh</button></div>
        {charts.length ? <div className="module-table-wrap"><table className="module-table"><thead><tr><th>Chart</th><th>Milk type</th><th>Basis</th><th>Status</th></tr></thead><tbody>{charts.map((chart) => <tr key={chart.id}><td>{chart.name}</td><td>{chart.milk_type}</td><td>{chart.basis.replace('_', ' + ')}</td><td><span className={`status-pill ${chart.active ? 'good' : 'pending'}`}>{chart.active ? 'Active' : 'Inactive'}</span></td></tr>)}</tbody></table></div> : <div className="empty-state"><span className="empty-icon"><Settings2 size={21} /></span><strong>No rate chart published yet</strong><p>Add a rate table below before entering milk collections.</p></div>}
      </section>

      <form className="panel rate-chart-form" onSubmit={(event) => void publish(event)}>
        <div className="panel-heading"><div><h2><Plus size={16} /> Publish a rate table</h2><p>A published rate table is immutable. Future changes create a new version.</p></div></div>
        <div className="collection-fields rate-chart-fields">
          <label className="field-label">Milk type<select value={milkType} onChange={(event) => setMilkType(event.target.value)}><option value="COW">Cow</option><option value="BUFFALO">Buffalo</option></select></label>
          <label className="field-label">Calculation basis<select value={basis} onChange={(event) => setBasis(event.target.value as RateBasis)}><option value="FAT">FAT</option><option value="SNF">SNF</option><option value="FAT_SNF">FAT + SNF</option></select></label>
          <label className="field-label">Chart<select value={chartId} onChange={(event) => setChartId(event.target.value)}><option value="">Create new chart</option>{compatibleCharts.map((chart) => <option key={chart.id} value={chart.id}>{chart.name}{chart.active ? ' · active' : ''}</option>)}</select></label>
          {!chartId && <label className="field-label">Chart name<input required maxLength={120} value={chartName} onChange={(event) => setChartName(event.target.value)} placeholder="e.g. Standard cow rates" /></label>}
          <label className="field-label">Effective date<input type="date" value={effectiveDate} onChange={(event) => setEffectiveDate(event.target.value)} required /></label>
          <label className="field-label">Effective time <small>India time</small><input type="time" value={effectiveTime} onChange={(event) => setEffectiveTime(event.target.value)} required /></label>
          <label className="field-label full-field">Rate rows <small>CSV · {basis === 'FAT_SNF' ? 'FAT,SNF,RATE' : `${basis},RATE`}</small><textarea className="rate-csv-input" value={csv} onChange={(event) => setCsv(event.target.value)} spellCheck={false} rows={9} /></label>
        </div>
        <div className="rate-chart-help">Use decimal values with at most 3 places for FAT/SNF and 4 places for rates. Duplicate FAT/SNF points are rejected.</div>
        <div className="rate-chart-actions"><span>Publishing requires an internet connection and owner or manager access.</span><button className="primary-button" type="submit" disabled={busy || !navigator.onLine}>{busy ? <><LoaderCircle className="spin" size={16} /> Publishing…</> : <>Validate and publish</>}</button></div>
      </form>
    </section>
  );
}
