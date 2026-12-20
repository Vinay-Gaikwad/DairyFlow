import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  LoaderCircle,
  Pencil,
  Plus,
  Save,
  Settings2,
  Trash2,
  X,
} from 'lucide-react';
import type { RateBasis } from '@dairyflow/types';
import type { DairySession } from '@dairyflow/shared';
import { refreshLocalReferenceData } from './mirror-data.js';
import { parseRateChartTableRows, type RateEntryDraft } from './rate-chart-table.js';
import { supabase } from './supabase.js';

interface RateChartRow {
  id: string;
  name: string;
  milk_type: 'COW' | 'BUFFALO';
  basis: RateBasis;
  active: boolean;
}

interface RateSlot {
  milkType: RateChartRow['milk_type'];
  basis: RateBasis;
  title: string;
}

const RATE_SLOTS: readonly RateSlot[] = [
  { milkType: 'COW', basis: 'FAT', title: 'Cow · FAT' },
  { milkType: 'BUFFALO', basis: 'FAT', title: 'Buffalo · FAT' },
  { milkType: 'COW', basis: 'SNF', title: 'Cow · SNF' },
  { milkType: 'BUFFALO', basis: 'SNF', title: 'Buffalo · SNF' },
  { milkType: 'COW', basis: 'FAT_SNF', title: 'Cow · FAT + SNF' },
  { milkType: 'BUFFALO', basis: 'FAT_SNF', title: 'Buffalo · FAT + SNF' },
];

const emptyRateEntry = (): RateEntryDraft => ({ fat: '', snf: '', rate: '' });

export function RateChartsPage({ session }: { session: DairySession }) {
  const editorRef = useRef<HTMLFormElement>(null);
  const [charts, setCharts] = useState<readonly RateChartRow[]>([]);
  const [selectedSlot, setSelectedSlot] = useState<
    (RateSlot & { chart: RateChartRow | null }) | null
  >(null);
  const [entries, setEntries] = useState<RateEntryDraft[]>([emptyRateEntry()]);
  const [busy, setBusy] = useState(false);
  const [loadingRates, setLoadingRates] = useState(false);
  const [archivingChartId, setArchivingChartId] = useState('');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const canManage = session.role === 'OWNER' || session.role === 'MANAGER';
  const configuredSlots = new Set(charts.map((chart) => `${chart.milk_type}:${chart.basis}`));

  const load = useCallback(async () => {
    if (!supabase) return;
    const client = supabase;
    const { data, error: queryError } = await client
      .from('rate_charts')
      .select('id, name, milk_type, basis, active')
      .eq('dairy_id', session.dairyId)
      .is('archived_at', null)
      .order('milk_type')
      .order('basis');
    if (queryError) throw new Error('Unable to load rate charts for this dairy.');
    setCharts((data ?? []) as unknown as RateChartRow[]);
  }, [session.dairyId]);

  useEffect(() => {
    void load().catch((reason: unknown) =>
      setError(reason instanceof Error ? reason.message : 'Unable to load rate charts.'),
    );
  }, [load]);

  useEffect(() => {
    if (!selectedSlot) return;
    const frame = window.requestAnimationFrame(() => editorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
    return () => window.cancelAnimationFrame(frame);
  }, [selectedSlot]);

  useEffect(() => {
    const refresh = () => { void load().catch((reason: unknown) => setError(reason instanceof Error ? reason.message : 'Unable to refresh charts.')); };
    window.addEventListener('dairyflow:data-changed', refresh);
    return () => window.removeEventListener('dairyflow:data-changed', refresh);
  }, [load]);

  const openSlot = async (slot: RateSlot, chart: RateChartRow | null) => {
    setError('');
    setSuccess('');
    setLoadingRates(true);
    try {
      let loadedEntries: RateEntryDraft[] = [emptyRateEntry()];
      if (chart && supabase) {
        const { data: versions, error: versionError } = await supabase
          .from('rate_chart_versions')
          .select('id')
          .eq('dairy_id', session.dairyId)
          .eq('rate_chart_id', chart.id)
          .order('version', { ascending: false })
          .limit(1);
        if (versionError) throw new Error('Unable to load the current rates for this chart.');
        const versionId = versions?.[0]?.id;
        if (versionId) {
          const savedRows: {
            fat: string | number | null;
            snf: string | number | null;
            rate: string | number;
          }[] = [];
          const pageSize = 1000;
          for (let from = 0; ; from += pageSize) {
            const { data: rateRows, error: entriesError } = await supabase
              .from('rate_chart_entries')
              .select('id, fat, snf, rate')
              .eq('dairy_id', session.dairyId)
              .eq('rate_chart_version_id', versionId)
              .order('fat', { ascending: true, nullsFirst: true })
              .order('snf', { ascending: true, nullsFirst: true })
              .order('id')
              .range(from, from + pageSize - 1);
            if (entriesError)
              throw new Error('Unable to load the current rate rows for this chart.');
            const page = (rateRows ?? []) as unknown as typeof savedRows;
            savedRows.push(...page);
            if (page.length < pageSize) break;
          }
          if (savedRows.length) {
            loadedEntries = savedRows.map((row) => ({
              fat: row.fat === null ? '' : String(row.fat),
              snf: row.snf === null ? '' : String(row.snf),
              rate: String(row.rate),
            }));
          }
        }
      }
      setEntries(loadedEntries);
      setSelectedSlot({ ...slot, chart });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to open this rate chart.');
    } finally {
      setLoadingRates(false);
    }
  };

  const updateEntry = (rowIndex: number, field: keyof RateEntryDraft, value: string) => {
    setEntries((current) =>
      current.map((row, index) => (index === rowIndex ? { ...row, [field]: value } : row)),
    );
  };

  const publish = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError('');
    setSuccess('');
    if (!selectedSlot) return;
    if (!supabase || !navigator.onLine) {
      setError('Connect to the internet to publish rate changes.');
      return;
    }

    let parsedEntries;
    try {
      parsedEntries = parseRateChartTableRows(selectedSlot.basis, entries);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Check the rate rows and try again.');
      return;
    }

    setBusy(true);
    try {
      const { data, error: publishError } = await supabase.rpc('publish_rate_chart_version_now', {
        p_dairy_id: session.dairyId,
        p_chart_id: selectedSlot.chart?.id ?? null,
        p_chart_name: selectedSlot.chart?.name || selectedSlot.title,
        p_milk_type: selectedSlot.milkType,
        p_basis: selectedSlot.basis,
        p_entries: parsedEntries,
      });
      if (publishError) {
        throw new Error(publishError.message || 'The rate chart could not be published.');
      }
      const result = data as { version?: number } | null;
      const publishedVersion = result?.version;
      const title = selectedSlot.title;
      setSelectedSlot(null);
      setEntries([emptyRateEntry()]);
      try {
        await load();
        await refreshLocalReferenceData(supabase, session);
        window.dispatchEvent(new Event('dairyflow:reference-data-refreshed'));
        window.dispatchEvent(new Event('dairyflow:data-changed'));
        setSuccess(
          `${title} rates saved and published${publishedVersion ? ` as version ${publishedVersion}` : ''}. They remain in effect until you publish a change.`,
        );
      } catch (reason) {
        const detail = reason instanceof Error ? reason.message : 'Refresh failed.';
        setError(
          `Rates were published, but this device could not refresh its offline rate table. Refresh dairy data before collecting: ${detail}`,
        );
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'The rate chart could not be published.');
    } finally {
      setBusy(false);
    }
  };

  const archiveChart = async (chart: RateChartRow) => {
    if (!supabase || !navigator.onLine) {
      setError('Connect to the internet to delete a rate chart.');
      return;
    }
    const usageWarning = chart.active
      ? ' New collections using this milk type and basis will need another chart before they can be calculated.'
      : '';
    if (
      !window.confirm(
        `Delete “${chart.name}” (${chart.milk_type} · ${chart.basis.replace('_', ' + ')})? It will be archived, while past collection records keep their saved rate.${usageWarning}`,
      )
    )
      return;

    setError('');
    setSuccess('');
    setArchivingChartId(chart.id);
    try {
      const { data, error: archiveError } = await supabase
        .from('rate_charts')
        .update({
          active: false,
          archived_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq('id', chart.id)
        .eq('dairy_id', session.dairyId)
        .is('archived_at', null)
        .select('id')
        .maybeSingle();
      if (archiveError)
        throw new Error(archiveError.message || 'The rate chart could not be deleted.');
      if (!data)
        throw new Error(
          'This rate chart was already deleted or is no longer available. Refresh the list and try again.',
        );

      setCharts((current) => current.filter((item) => item.id !== chart.id));
      if (selectedSlot?.chart?.id === chart.id) setSelectedSlot(null);
      try {
        await refreshLocalReferenceData(supabase, session);
        window.dispatchEvent(new Event('dairyflow:reference-data-refreshed'));
        window.dispatchEvent(new Event('dairyflow:data-changed'));
        setSuccess(
          `“${chart.name}” was deleted. Past collection records retain their saved rates.`,
        );
      } catch (refreshReason) {
        const detail = refreshReason instanceof Error ? refreshReason.message : 'Refresh failed.';
        setError(
          `“${chart.name}” was deleted, but this device could not refresh its local rates. Refresh dairy data before collecting: ${detail}`,
        );
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'The rate chart could not be deleted.');
    } finally {
      setArchivingChartId('');
    }
  };

  if (!canManage)
    return (
      <section className="module-page">
        <div className="inline-error" role="status">
          Only dairy owners and managers can manage rate charts.
        </div>
      </section>
    );

  const visibleFields: (keyof RateEntryDraft)[] =
    selectedSlot?.basis === 'FAT'
      ? ['fat', 'rate']
      : selectedSlot?.basis === 'SNF'
        ? ['snf', 'rate']
        : ['fat', 'snf', 'rate'];
  const columnTitles: Record<keyof RateEntryDraft, string> = {
    fat: 'FAT (%)',
    snf: 'SNF (%)',
    rate: 'Rate (₹ / L)',
  };

  return (
    <section className="module-page">
      <div className="collection-page-heading">
        <div>
          <div className="eyebrow">FINANCIAL SETUP</div>
          <h1>Rate charts</h1>
          <p>Set up to six charts: FAT, SNF and FAT + SNF for cow and buffalo milk.</p>
        </div>
        <span className={`save-state ${navigator.onLine ? 'network-on' : 'network-off'}`}>
          <span />
          {navigator.onLine ? 'Online publishing' : 'Offline · view only'}
        </span>
      </div>
      {success && (
        <div className="success-banner">
          <span>
            <Check size={15} />
          </span>
          {success}
          <button onClick={() => setSuccess('')} aria-label="Dismiss">
            <X size={15} />
          </button>
        </div>
      )}
      {error && (
        <div className="inline-error" role="alert">
          <AlertCircle size={15} />
          {error}
        </div>
      )}

      <section className="panel module-panel rate-chart-list">
        <div className="panel-heading">
          <div>
            <h2>Six rate chart slots</h2>
            <p>
              {configuredSlots.size} of 6 configured · published rates remain active until you
              publish a change.
            </p>
          </div>
          <button
            className="refresh-button"
            onClick={() =>
              void load().catch((reason: unknown) =>
                setError(reason instanceof Error ? reason.message : 'Unable to refresh charts.'),
              )
            }
            disabled={loadingRates}
          >
            <Settings2 size={15} /> Refresh
          </button>
        </div>
        <div className="module-table-wrap">
          <table className="module-table rate-slot-table">
            <thead>
              <tr>
                <th>Milk type</th>
                <th>Basis</th>
                <th>Chart</th>
                <th>Status</th>
                <th className="rate-chart-actions-cell">Actions</th>
              </tr>
            </thead>
            <tbody>
              {RATE_SLOTS.map((slot) => {
                const chart =
                  charts.find(
                    (item) => item.milk_type === slot.milkType && item.basis === slot.basis,
                  ) ?? null;
                return (
                  <tr key={`${slot.milkType}:${slot.basis}`}>
                    <td>{slot.milkType === 'COW' ? 'Cow' : 'Buffalo'}</td>
                    <td>{slot.basis.replace('_', ' + ')}</td>
                    <td>{chart?.name ?? '—'}</td>
                    <td>
                      <span
                        className={`status-pill ${chart?.active ? 'good' : chart ? 'pending' : 'unconfigured'}`}
                      >
                        {chart ? (chart.active ? 'Active' : 'Inactive') : 'Not set up'}
                      </span>
                    </td>
                    <td className="rate-chart-actions-cell">
                      <div className="rate-slot-actions">
                        <button
                          className="secondary-button"
                          type="button"
                          disabled={
                            busy || loadingRates || Boolean(archivingChartId) || !navigator.onLine
                          }
                          onClick={() => void openSlot(slot, chart)}
                          aria-label={`${chart ? 'Edit' : 'Set up'} ${slot.title} rates`}
                        >
                          {loadingRates ? (
                            <LoaderCircle size={13} className="spin" />
                          ) : chart ? (
                            <Pencil size={13} />
                          ) : (
                            <Plus size={13} />
                          )}
                          {chart ? 'Edit rates' : 'Set up'}
                        </button>
                        {chart && (
                          <button
                            className="danger-button"
                            type="button"
                            disabled={
                              busy || loadingRates || Boolean(archivingChartId) || !navigator.onLine
                            }
                            onClick={() => void archiveChart(chart)}
                            aria-label={`Delete ${slot.title} rate chart`}
                            title="Delete rate chart"
                          >
                            {archivingChartId === chart.id ? (
                              <LoaderCircle size={13} className="spin" />
                            ) : (
                              <Trash2 size={13} />
                            )}
                            <span>{archivingChartId === chart.id ? 'Deleting…' : 'Delete'}</span>
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {selectedSlot && (
        <form ref={editorRef} className="panel rate-chart-form" onSubmit={(event) => void publish(event)}>
          <div className="panel-heading">
            <div>
              <h2>
                {selectedSlot.chart ? <Pencil size={16} /> : <Plus size={16} />}
                {selectedSlot.chart ? ' Edit rates' : ' Set up rates'} · {selectedSlot.title}
              </h2>
              <p>
                Published rates apply to collections until you publish a change. Earlier saved
                collections keep their original rates.
              </p>
            </div>
            <button
              className="icon-button"
              type="button"
              aria-label="Close rate editor"
              disabled={busy}
              onClick={() => {
                setSelectedSlot(null);
                setError('');
              }}
            >
              <X size={16} />
            </button>
          </div>
          <div className="rate-entry-toolbar">
            <span>
              Enter each rate as rupees per litre. FAT/SNF values support up to 3 decimals; rates
              support up to 4.
            </span>
            <button
              className="secondary-button"
              type="button"
              disabled={busy}
              onClick={() => setEntries((current) => [...current, emptyRateEntry()])}
            >
              <Plus size={14} /> Add row
            </button>
          </div>
          <div className="rate-entry-table-wrap">
            <table className="rate-entry-table">
              <thead>
                <tr>
                  {visibleFields.map((field) => (
                    <th key={field}>{columnTitles[field]}</th>
                  ))}
                  <th aria-label="Row actions" />
                </tr>
              </thead>
              <tbody>
                {entries.map((row, rowIndex) => (
                  <tr key={rowIndex}>
                    {visibleFields.map((field) => (
                      <td key={field}>
                        <input
                          className="rate-entry-input"
                          type="text"
                          inputMode="decimal"
                          value={row[field]}
                          onChange={(event) => updateEntry(rowIndex, field, event.target.value)}
                          placeholder={field === 'rate' ? '0.0000' : '0.000'}
                          aria-label={`${columnTitles[field]} row ${rowIndex + 1}`}
                        />
                      </td>
                    ))}
                    <td className="rate-entry-remove-cell">
                      <button
                        className="icon-button rate-row-remove"
                        type="button"
                        disabled={entries.length <= 1 || busy}
                        onClick={() =>
                          setEntries((current) => current.filter((_, index) => index !== rowIndex))
                        }
                        aria-label={`Remove rate row ${rowIndex + 1}`}
                        title="Remove row"
                      >
                        <Trash2 size={14} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="rate-chart-actions">
            <span>
              Publishing requires an internet connection. Each publish creates a version for audit
              history.
            </span>
            <div>
              <button
                className="secondary-button"
                type="button"
                disabled={busy}
                onClick={() => {
                  setSelectedSlot(null);
                  setError('');
                }}
              >
                Cancel
              </button>
              <button className="primary-button" type="submit" disabled={busy || !navigator.onLine}>
                {busy ? (
                  <>
                    <LoaderCircle className="spin" size={15} /> Publishing…
                  </>
                ) : (
                  <>
                    <Save size={14} /> Save and publish rates
                  </>
                )}
              </button>
            </div>
          </div>
        </form>
      )}
    </section>
  );
}
