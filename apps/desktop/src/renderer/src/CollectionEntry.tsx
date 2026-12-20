import { useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { AlertCircle, Check, Download, LoaderCircle, Milk, Pencil, Printer, RefreshCw, Search, Trash2, X } from 'lucide-react';
import { sumMoney } from '@dairyflow/domain';
import { displayReceiptNumber, formatInr, systemLocalDateTime } from '@dairyflow/utils';
import { collectionDraftStorageSchema, localCollectionInputSchema } from '@dairyflow/validation';
import type { DairySession } from '@dairyflow/shared';
import type { LocalCollectionQuote, LocalCustomerSearchResult, SavedLocalCollection } from '@dairyflow/database';
import type { DailyReceiptModel } from '@dairyflow/printing';
import { renderDailyReceiptHtml } from '@dairyflow/printing';
import { supabase } from './supabase.js';
import { syncLocalOutbox } from './sync-outbox.js';
import { refreshLocalReferenceData } from './mirror-data.js';
import { collectionQuoteErrorMessage } from './collection-errors.js';
import { displayTime12, parseTime12, shiftForTime } from './collection-time.js';
import { parseCollectionVoidResponse } from './collection-void.js';
import { MilkSalesPanel } from './MilkSalesPanel.js';

type CollectionForm = ReturnType<typeof collectionDraftStorageSchema.parse>;

function customerMilkTypes(customer: LocalCustomerSearchResult): string[] {
  try {
    const value: unknown = JSON.parse(customer.milk_types_json);
    if (Array.isArray(value) && value.every((item) => typeof item === 'string')) return value;
  } catch {
    // Older cached customer rows only have the legacy single milk type.
  }
  return [customer.milk_type];
}

function makeEmptyForm(): CollectionForm {
  const clock = systemLocalDateTime();
  const hour = Number(clock.time.slice(0, 2));
  return {
    customerId: null,
    customerSearch: '',
    collectionDate: clock.date,
    collectionTime: clock.time,
    shift: shiftForTime(clock.time) ?? (hour < 15 ? 'MORNING' : 'EVENING'),
    milkType: 'COW',
    rateBasis: 'FAT',
    quantityLiters: '',
    fat: '',
    snf: '',
    clr: '',
    bonus: '0.00',
    reduction: '0.00',
    loanRecoveryOverride: '',
    otherAdjustment: '0.00',
  };
}

function buildInput(form: CollectionForm, session: DairySession, deviceId: string) {
  const { loanRecoveryOverride } = form;
  return localCollectionInputSchema.safeParse({
    customerId: form.customerId,
    collectionDate: form.collectionDate,
    collectionTime: form.collectionTime,
    shift: form.shift,
    milkType: form.milkType,
    rateBasis: form.rateBasis,
    quantityLiters: form.quantityLiters,
    fat: form.fat.trim() || '0',
    snf: form.rateBasis === 'FAT' ? null : form.snf.trim() || null,
    clr: form.clr.trim() || null,
    bonus: form.bonus,
    reduction: form.reduction,
    otherAdjustment: '0.00',
    draftId: session.userId,
    dairyId: session.dairyId,
    deviceId,
    userId: session.userId,
    role: session.role,
    loanRecovery: '0.00',
    ...(loanRecoveryOverride.trim()
      ? { loanRecoveryOverride: loanRecoveryOverride.trim() }
      : {}),
  });
}

export function CollectionEntry({ session }: { session: DairySession }) {
  const queryClient = useQueryClient();
  const searchRef = useRef<HTMLInputElement>(null);
  const [form, setForm] = useState<CollectionForm>(() => makeEmptyForm());
  const [timeText, setTimeText] = useState(() => displayTime12(systemLocalDateTime().time));
  const [reductionText, setReductionText] = useState('0.00');
  const reductionEditing = useRef(false);
  const [usesLiveClock, setUsesLiveClock] = useState(true);
  const [deviceId, setDeviceId] = useState('');
  const [ready, setReady] = useState(false);
  const [customers, setCustomers] = useState<readonly LocalCustomerSearchResult[]>([]);
  const [searchingCustomers, setSearchingCustomers] = useState(false);
  const [selectedCustomer, setSelectedCustomer] = useState<LocalCustomerSearchResult | null>(null);
  const [quote, setQuote] = useState<LocalCollectionQuote | null>(null);
  const [quoteError, setQuoteError] = useState('');
  const [referenceDataRevision, setReferenceDataRevision] = useState(0);
  const [refreshingRates, setRefreshingRates] = useState(false);
  const [receipt, setReceipt] = useState<SavedLocalCollection | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [messageSuccess, setMessageSuccess] = useState(false);
  const [printMessage, setPrintMessage] = useState('');
  const [todayMetrics, setTodayMetrics] = useState<{ totalLiters: string; totalPayable: string; activeCustomers: number } | null>(null);
  const [recentCollections, setRecentCollections] = useState<readonly SavedLocalCollection[]>([]);
  const [recentAction, setRecentAction] = useState<{ row: SavedLocalCollection; mode: 'edit' | 'delete' } | null>(null);
  const [recentActionReason, setRecentActionReason] = useState('');

  const refreshTodaySummary = async () => {
    const date = systemLocalDateTime().date;
    const [metrics, rows] = await Promise.all([
      window.dairyFlow.local.getDashboardMetrics(date),
      window.dairyFlow.local.listCollections(8, 0, { collectionDate: date }),
    ]);
    setTodayMetrics(metrics);
    setRecentCollections(rows);
  };

  useEffect(() => {
    if (reductionEditing.current) return;
    setReductionText(sumMoney([form.reduction || '0.00', quote?.loanRecovery ?? '0.00']));
  }, [form.reduction, quote?.loanRecovery]);

  useEffect(() => {
    let active = true;
    void Promise.all([
      window.dairyFlow.getDeviceId(),
      window.dairyFlow.local.getDraft(session.userId),
      window.dairyFlow.local.listCustomers(),
    ]).then(([nextDeviceId, rawDraft, list]) => {
      if (!active) return;
      setDeviceId(nextDeviceId);
      const parsedDraft = collectionDraftStorageSchema.safeParse(rawDraft);
      if (parsedDraft.success) {
        const clock = systemLocalDateTime();
        setForm({ ...parsedDraft.data, collectionDate: clock.date, collectionTime: clock.time, shift: shiftForTime(clock.time) ?? parsedDraft.data.shift });
        setTimeText(displayTime12(clock.time));
      }
      setCustomers(list);
      const restoredCustomerId = parsedDraft.success ? parsedDraft.data.customerId : null;
      if (restoredCustomerId) setSelectedCustomer(list.find((customer) => customer.id === restoredCustomerId) ?? null);
      setReady(true);
    }).catch(() => {
      if (active) {
        setMessage('Secure local data could not be opened. The collection has not been saved.');
        setReady(true);
      }
    });
    return () => { active = false; };
  }, [session.userId]);

  useEffect(() => {
    if (!ready || receipt || !usesLiveClock) return;
    const refreshClock = () => {
      const clock = systemLocalDateTime();
      setTimeText(displayTime12(clock.time));
      setForm((current) =>
        current.collectionDate === clock.date && current.collectionTime === clock.time
          ? current
          : { ...current, collectionDate: clock.date, collectionTime: clock.time, shift: shiftForTime(clock.time) ?? current.shift },
      );
    };
    refreshClock();
    const timer = window.setInterval(refreshClock, 10_000);
    return () => window.clearInterval(timer);
  }, [ready, receipt, usesLiveClock]);

  useEffect(() => {
    if (!ready || receipt) return;
    const timer = window.setTimeout(() => {
      void window.dairyFlow.local.saveDraft(session.userId, form).catch(() => {
        setMessage('This draft could not be saved. Check local storage before continuing.');
      });
    }, 350);
    return () => window.clearTimeout(timer);
  }, [form, ready, receipt, session.userId]);

  useEffect(() => {
    if (!ready) return;
    const refresh = () => { void refreshTodaySummary().catch(() => undefined); };
    refresh();
    window.addEventListener('dairyflow:data-changed', refresh);
    window.addEventListener('dairyflow:reference-data-refreshed', refresh);
    const timer = window.setInterval(refresh, 30_000);
    return () => {
      window.removeEventListener('dairyflow:data-changed', refresh);
      window.removeEventListener('dairyflow:reference-data-refreshed', refresh);
      window.clearInterval(timer);
    };
  }, [ready]);

  useEffect(() => {
    let active = true;
    const query = form.customerSearch.trim();
    if (!ready || query.length < 1) {
      setCustomers([]);
      setSearchingCustomers(false);
      return () => { active = false; };
    }
    setSearchingCustomers(true);
    const timer = window.setTimeout(() => {
      void window.dairyFlow.local.searchCustomers(query).then((matches) => {
        if (!active) return;
        setCustomers(matches);
        setSearchingCustomers(false);
      }).catch(() => {
        if (!active) return;
        setCustomers([]);
        setSearchingCustomers(false);
      });
    }, 180);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [form.customerSearch, ready]);

  useEffect(() => {
    if (!ready) return;
    const refreshAfterSync = () => {
      setReferenceDataRevision((current) => current + 1);
      const query = form.customerSearch.trim();
      void Promise.all([
        window.dairyFlow.local.listCustomers(),
        query ? window.dairyFlow.local.searchCustomers(query) : Promise.resolve([]),
      ]).then(([list, matches]) => {
        setCustomers(matches);
        setSearchingCustomers(false);
        if (form.customerId) setSelectedCustomer(list.find((customer) => customer.id === form.customerId) ?? null);
      }).catch(() => setMessage('Customer data could not be refreshed on this device.'));
    };
    window.addEventListener('dairyflow:reference-data-refreshed', refreshAfterSync);
    return () => window.removeEventListener('dairyflow:reference-data-refreshed', refreshAfterSync);
  }, [form.customerId, form.customerSearch, ready]);

  const input = useMemo(() => {
    if (!deviceId || !form.customerId) return null;
    const result = buildInput(form, session, deviceId);
    return result.success ? result.data : null;
  }, [deviceId, form, session]);

  useEffect(() => {
    setQuote(null);
    setQuoteError('');
    const qualityReady = form.rateBasis === 'FAT' ? Boolean(form.fat) : form.rateBasis === 'SNF' ? Boolean(form.snf) : Boolean(form.fat && form.snf);
    if (!input || !form.quantityLiters || !qualityReady) return;
    const timer = window.setTimeout(() => {
      void window.dairyFlow.local.quoteCollection(input).then((result) => {
        setQuote(result);
        setQuoteError('');
      }).catch((error: unknown) => {
        setQuote(null);
        setQuoteError(collectionQuoteErrorMessage(error));
      });
    }, 220);
    return () => window.clearTimeout(timer);
  }, [form.fat, form.snf, form.clr, form.quantityLiters, form.collectionDate, form.collectionTime, form.shift, form.milkType, form.rateBasis, form.bonus, form.reduction, form.loanRecoveryOverride, form.otherAdjustment, input, referenceDataRevision]);

  const update = <K extends keyof CollectionForm>(key: K, value: CollectionForm[K]) => {
    setForm((current) => {
      if (key === 'collectionTime') {
        const normalized = String(value);
        return { ...current, collectionTime: normalized, shift: shiftForTime(normalized) ?? current.shift };
      }
      return { ...current, [key]: value };
    });
    if (key === 'collectionDate' || key === 'collectionTime') setUsesLiveClock(false);
    setMessage('');
    setMessageSuccess(false);
  };

  const useCurrentWindowsTime = () => {
    const clock = systemLocalDateTime();
    setTimeText(displayTime12(clock.time));
    setForm((current) => ({ ...current, collectionDate: clock.date, collectionTime: clock.time, shift: shiftForTime(clock.time) ?? current.shift }));
    setUsesLiveClock(true);
  };

  const editTotalReduction = (value: string) => {
    reductionEditing.current = true;
    setReductionText(value);
    const total = Number(value);
    const automaticRecovery = Number(quote?.loanRecovery ?? '0.00');
    if (value.trim() && Number.isFinite(total) && total >= automaticRecovery) {
      update('reduction', Math.max(0, total - automaticRecovery).toFixed(2));
      setMessage('');
    } else if (value.trim() && Number.isFinite(total) && total < automaticRecovery) {
      setMessage(`Reduction must include the automatic loan recovery of ${formatInr(quote?.loanRecovery ?? '0.00')}.`);
    }
  };

  const finishTotalReductionEdit = () => {
    reductionEditing.current = false;
    const automaticRecovery = Number(quote?.loanRecovery ?? '0.00');
    const total = Number(reductionText);
    if (!Number.isFinite(total) || total < automaticRecovery) {
      setForm((current) => ({ ...current, reduction: '0.00' }));
      setReductionText(sumMoney(['0.00', quote?.loanRecovery ?? '0.00']));
      if (Number.isFinite(total) && total < automaticRecovery) {
        setMessage(`Reduction includes the automatic loan recovery of ${formatInr(quote?.loanRecovery ?? '0.00')}.`);
      }
      return;
    }
    const manualReduction = Math.max(0, total - automaticRecovery).toFixed(2);
    setForm((current) => ({ ...current, reduction: manualReduction }));
    setReductionText(sumMoney([manualReduction, quote?.loanRecovery ?? '0.00']));
  };

  const selectCustomer = (customer: LocalCustomerSearchResult) => {
    setSelectedCustomer(customer);
    setSearchingCustomers(false);
    setForm((current) => ({
      ...current,
      customerId: customer.id,
      customerSearch: `${customer.customer_code} · ${customer.name}`,
      milkType: customerMilkTypes(customer).includes(current.milkType) ? current.milkType : (customerMilkTypes(customer)[0] ?? customer.milk_type),
    }));
  };

  const refreshDairyData = async () => {
    if (!navigator.onLine) {
      setQuoteError('Connect to the internet before refreshing dairy rates.');
      return;
    }
    if (!supabase) {
      setQuoteError('Dairy data is not configured on this device.');
      return;
    }
    setRefreshingRates(true);
    setQuoteError('');
    try {
      await refreshLocalReferenceData(supabase, session);
      window.dispatchEvent(new Event('dairyflow:reference-data-refreshed'));
    } catch (error) {
      setQuoteError(error instanceof Error ? error.message : 'Dairy rates could not be refreshed. Check your connection and try again.');
    } finally {
      setRefreshingRates(false);
    }
  };

  const save = async () => {
    if (!input || !quote) {
      setMessage(quoteError || `Choose a customer and enter a valid quantity and ${form.rateBasis === 'SNF' ? 'SNF' : form.rateBasis === 'FAT_SNF' ? 'FAT and SNF' : 'FAT'} value.`);
      return;
    }
    setBusy(true);
    setMessage('');
    setMessageSuccess(false);
    try {
      const saved = await window.dairyFlow.local.saveCollection(input);
      setReceipt(saved);
      setForm(makeEmptyForm());
      setUsesLiveClock(true);
      setSelectedCustomer(null);
      void queryClient.invalidateQueries({ queryKey: ['dashboard', session.dairyId] });
      window.dispatchEvent(new Event('dairyflow:data-changed'));
      void refreshTodaySummary().catch(() => undefined);
      setMessage('Saved on this device.');
      setMessageSuccess(true);
      if (supabase && navigator.onLine) {
        void syncLocalOutbox(supabase).catch(() => undefined);
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'The collection could not be saved locally.');
    } finally {
      setBusy(false);
    }
  };

  const applyRecentAction = async () => {
    if (!recentAction || !['OWNER', 'MANAGER'].includes(session.role)) return;
    const reason = recentActionReason.trim();
    if (reason.length < 3 || reason.length > 500) { setMessage('Enter a reason between 3 and 500 characters.'); return; }
    if (!navigator.onLine || !supabase) { setMessage('Connect to the dairy server to edit or delete a saved collection.'); return; }
    if (recentAction.row.syncStatus !== 'SYNCED' || recentAction.row.voidedAt) { setMessage('Sync this collection before changing it.'); return; }
    setBusy(true); setMessage(''); setMessageSuccess(false);
    try {
      const { data, error: rpcError } = await supabase.rpc('void_milk_collection', {
        p_dairy_id: session.dairyId, p_collection_id: recentAction.row.id, p_reason: reason,
      });
      if (rpcError) {
        if (rpcError.code === '22023' && rpcError.message.toLowerCase().includes('finalized')) throw new Error('A collection in a finalized bill cannot be changed.');
        throw new Error(rpcError.message || 'The collection could not be changed.');
      }
      const confirmation = parseCollectionVoidResponse(data, recentAction.row.id, session.dairyId, reason);
      const applied = await window.dairyFlow.local.applyCollectionVoid(confirmation);
      if (!applied) throw new Error('The server changed this collection, but the local record did not refresh. Refresh the collection list.');

      if (recentAction.mode === 'edit') {
        const customer = (await window.dairyFlow.local.listCustomers()).find((item) => item.id === recentAction.row.customerId);
        if (!customer) throw new Error('The old entry was voided, but its customer is no longer active on this device. Refresh dairy data before entering its correction.');
        setSelectedCustomer(customer);
        const time = recentAction.row.collectionTime;
        setForm({
          customerId: customer.id, customerSearch: `${customer.customer_code} · ${customer.name}`,
          collectionDate: recentAction.row.collectionDate, collectionTime: time,
          shift: recentAction.row.shift as CollectionForm['shift'], milkType: recentAction.row.milkType as CollectionForm['milkType'],
          rateBasis: recentAction.row.rateBasis ?? 'FAT', quantityLiters: recentAction.row.quantityLiters,
          fat: recentAction.row.fat, snf: recentAction.row.snf ?? '', clr: recentAction.row.clr ?? '',
          bonus: recentAction.row.bonus, reduction: recentAction.row.reduction,
          loanRecoveryOverride: '', otherAdjustment: '0.00',
        });
        setTimeText(displayTime12(time));
        setUsesLiveClock(false);
        setMessage('The original was voided with an audit reason. Correct the prefilled details and save the replacement collection.'); setMessageSuccess(true);
      } else {
        setMessage(`Receipt ${displayReceiptNumber(recentAction.row.receiptNumber)} was voided and audited.`); setMessageSuccess(true);
      }
      setRecentAction(null); setRecentActionReason('');
      await refreshTodaySummary();
      window.dispatchEvent(new Event('dairyflow:data-changed'));
    } catch (reasonError) {
      setMessage(reasonError instanceof Error ? reasonError.message : 'The collection could not be changed.');
    } finally { setBusy(false); }
  };

  const receiptModel: DailyReceiptModel | null = receipt ? {
    dairyName: session.dairyName,
    dairyCode: session.dairyCode,
    date: receipt.collectionDate.split('-').reverse().join('/'),
    time: displayTime12(receipt.collectionTime),
    receiptNumber: displayReceiptNumber(receipt.receiptNumber),
    customerCode: receipt.customerCode,
    customerName: receipt.customerName,
    shift: receipt.shift === 'MORNING' ? 'Morning' : 'Evening',
    milkType: receipt.milkType,
    quantityLiters: receipt.quantityLiters,
    fat: receipt.fat,
    snf: receipt.snf,
    clr: receipt.clr,
    rate: receipt.rate,
    grossAmount: receipt.grossAmount,
    reduction: sumMoney([receipt.reduction, receipt.loanRecovery]),
    loanRecovery: '0.00',
    bonus: receipt.bonus,
    netAmount: receipt.netAmount,
    footerMessage: session.dairyFooterMessage || 'Thank you',
  } : null;

  const print = async () => {
    if (!receiptModel) return;
    setPrintMessage('Opening print dialog…');
    const success = await window.dairyFlow.printDailyReceipt(receiptModel).catch(() => false);
    setPrintMessage(success ? 'Print dialog closed.' : 'No printer completed this job.');
  };

  const exportPdf = async () => {
    if (!receiptModel) return;
    setPrintMessage('Choose where to save the receipt PDF…');
    const result = await window.dairyFlow.exportDailyReceiptPdf(receiptModel).catch(() => 'FAILED' as const);
    setPrintMessage(result === 'SAVED' ? 'Receipt PDF saved.' : result === 'CANCELLED' ? 'PDF save cancelled.' : 'Receipt PDF could not be saved.');
  };

  if (!ready) return <div className="collection-loading"><LoaderCircle className="spin" size={20} /> Opening secure collection data…</div>;

  return (
    <section className="collection-workspace">
      <div className="collection-page-heading">
        <div><div className="eyebrow">MILK OPERATIONS</div><h1>Daily collection</h1><p>Enter, calculate and save a milk collection on this device.</p></div>
        <div className={`save-state ${navigator.onLine ? 'network-on' : 'network-off'}`}><span />{navigator.onLine ? 'Ready to sync' : 'Offline · local save enabled'}</div>
      </div>

      {receipt && receiptModel ? (
        <div className="receipt-dialog" role="dialog" aria-modal="true" aria-label="Collection receipt">
          <div className="receipt-dialog-card">
            <div className="receipt-dialog-head"><span className="receipt-success-icon"><Check size={19} /></span><div><h2>Collection saved</h2><p>{receipt.syncStatus === 'PENDING' ? 'The receipt is ready. Sync will retry when a connection is available.' : 'The entry is saved on this device.'}</p></div><button className="icon-button" onClick={() => { setReceipt(null); setMessage(''); window.setTimeout(() => searchRef.current?.focus(), 50); }} aria-label="Close receipt"><X size={18} /></button></div>
            <div className="receipt-dialog-body">
              <iframe title="79 by 150 millimeter receipt preview" className="receipt-preview" sandbox="" srcDoc={renderDailyReceiptHtml(receiptModel)} />
              <div className="receipt-summary"><span>Receipt number<strong>{displayReceiptNumber(receipt.receiptNumber)}</strong></span><span>Reduction<strong>{formatInr(sumMoney([receipt.reduction, receipt.loanRecovery]))}</strong></span><span>Net payable<strong>{formatInr(receipt.netAmount)}</strong></span></div>
            </div>
            <div className="receipt-dialog-actions"><button className="secondary-button" onClick={() => { setReceipt(null); setMessage(''); window.setTimeout(() => searchRef.current?.focus(), 50); }}>Close and enter next</button><button className="secondary-button" onClick={() => void exportPdf()}><Download size={15} /> Save PDF</button><button className="primary-button" onClick={() => void print()}><Printer size={16} /> Print receipt</button></div>
            {printMessage && <div className="receipt-print-message">{printMessage}</div>}
          </div>
        </div>
      ) : null}

      {recentAction && <div className="receipt-dialog" role="dialog" aria-modal="true" aria-label={recentAction.mode === 'edit' ? 'Correct collection' : 'Delete collection'}>
        <form className="module-dialog recent-collection-dialog" onSubmit={(event) => { event.preventDefault(); void applyRecentAction(); }}>
          <div className="module-dialog-heading"><div><h2>{recentAction.mode === 'edit' ? 'Correct collection' : 'Delete collection'}</h2><p>Receipt {displayReceiptNumber(recentAction.row.receiptNumber)} · {recentAction.row.customerCode} · {recentAction.row.customerName}</p></div><button type="button" className="icon-button" onClick={() => setRecentAction(null)} aria-label="Close"><X size={17} /></button></div>
          <p className="muted-copy">The saved record will be voided on the server with this audit reason. {recentAction.mode === 'edit' ? 'Its details will then load into the collection form for correction and replacement.' : 'Its financial history remains available in records.'}</p>
          <label className="field-label">Reason<textarea required minLength={3} maxLength={500} rows={3} value={recentActionReason} onChange={(event) => setRecentActionReason(event.target.value)} placeholder={recentAction.mode === 'edit' ? 'For example: incorrect FAT value' : 'For example: duplicate entry'} /></label>
          <div className="module-dialog-actions"><button type="button" className="secondary-button" onClick={() => setRecentAction(null)}>Cancel</button><button type="submit" className="danger-button" disabled={busy || !navigator.onLine}>{busy ? 'Saving…' : recentAction.mode === 'edit' ? 'Void and correct' : 'Void collection'}</button></div>
        </form>
      </div>}

      <section className="panel collection-today-panel">
        <div className="panel-heading"><div><h2>Today at the dairy</h2><p>Live summary of saved collections for {systemLocalDateTime().date.split('-').reverse().join('/')}</p></div><button className="refresh-button" type="button" onClick={() => void refreshTodaySummary()}><RefreshCw size={14} /> Refresh</button></div>
        <div className="collection-today-metrics"><article><span>Milk collected</span><strong>{todayMetrics?.totalLiters ?? '0.000'} L</strong></article><article><span>Net payable</span><strong>{formatInr(todayMetrics?.totalPayable ?? '0.00')}</strong></article><article><span>Active customers</span><strong>{todayMetrics?.activeCustomers ?? '0'}</strong></article></div>
        <div className="recent-collection-heading"><h3>Recent collections</h3><span>{recentCollections.filter((row) => !row.voidedAt).length} active today</span></div>
        {recentCollections.length ? <div className="recent-collection-list">{recentCollections.map((row) => <article className={`recent-collection-row ${row.voidedAt ? 'is-voided' : ''}`} key={row.id}>
          <div className="recent-collection-main"><strong>{displayReceiptNumber(row.receiptNumber)} · {row.customerCode} · {row.customerName}</strong><small>{row.shift === 'MORNING' ? 'Morning' : 'Evening'} · {row.milkType} · {row.quantityLiters} L · FAT {row.fat} · {displayTime12(row.collectionTime)}</small></div>
          <div className="recent-collection-total"><strong>{formatInr(row.netAmount)}</strong>{row.voidedAt ? <small>Voided</small> : null}</div>
          {!row.voidedAt && <div className="recent-collection-actions"><button className="secondary-button" disabled={!navigator.onLine || row.syncStatus !== 'SYNCED' || !['OWNER', 'MANAGER'].includes(session.role)} onClick={() => { setRecentAction({ row, mode: 'edit' }); setRecentActionReason(''); }}><Pencil size={13} /> Edit</button><button className="danger-button" disabled={!navigator.onLine || row.syncStatus !== 'SYNCED' || !['OWNER', 'MANAGER'].includes(session.role)} onClick={() => { setRecentAction({ row, mode: 'delete' }); setRecentActionReason(''); }}><Trash2 size={13} /> Delete</button></div>}
        </article>)}</div> : <div className="empty-state"><strong>No collections saved today</strong><p>Entries you save will appear here with correction and delete actions.</p></div>}
        {recentCollections.some((row) => row.syncStatus !== 'SYNCED' && !row.voidedAt) && <p className="muted-copy">Pending entries must sync before they can be edited or deleted.</p>}
      </section>

      <div className="collection-grid">
        <section className="collection-form-card">
          <div className="collection-section-title"><div className="section-icon blue"><Milk size={17} /></div><div><h2>Collection details</h2><p>{session.dairyName} · {session.dairyCode}</p></div></div>
          <div className="collection-fields">
            <label className="field-label full-field">Customer search
              <div className="customer-search-wrap"><Search size={16} /><input ref={searchRef} value={form.customerSearch} onChange={(event) => { const value = event.target.value; setCustomers([]); setSearchingCustomers(Boolean(value.trim())); setSelectedCustomer(null); update('customerId', null); update('customerSearch', value); }} onKeyDown={(event) => { if (event.key !== 'Enter' || selectedCustomer) return; if (customers[0]) { event.preventDefault(); selectCustomer(customers[0]); } else if (searchingCustomers) { event.preventDefault(); } }} placeholder="Code, name or mobile" autoComplete="off" /><kbd>Enter</kbd></div>
              {customers.length > 0 && !selectedCustomer && form.customerSearch.trim() && <div className="customer-results">{customers.slice(0, 8).map((customer) => <button key={customer.id} type="button" onClick={() => selectCustomer(customer)}><strong>{customer.customer_code}</strong><span>{customer.name}</span><small>{customer.mobile ?? customer.milk_type}</small></button>)}</div>}
              {searchingCustomers && !selectedCustomer && <small className="field-help">Searching customers…</small>}
              {!form.customerSearch.trim() && <small className="field-help">Search cached customers by code, name or mobile.</small>}
              {form.customerSearch.trim() && customers.length === 0 && !selectedCustomer && !searchingCustomers && <small className="field-help">No matching customer in the local dairy list.</small>}
            </label>
            <label className="field-label">Collection date<input type="date" value={form.collectionDate} onChange={(event) => update('collectionDate', event.target.value)} /></label>
            <label className="field-label">Time (12-hour)<input type="text" inputMode="text" value={timeText} onChange={(event) => { const value = event.target.value; setUsesLiveClock(false); setTimeText(value); const parsed = parseTime12(value); if (parsed) update('collectionTime', parsed); }} onBlur={() => { const parsed = parseTime12(timeText); if (parsed) setTimeText(displayTime12(parsed)); else setTimeText(displayTime12(form.collectionTime)); }} placeholder="05:30 AM" aria-label="Collection time in 12-hour format" /></label>
            <div className="collection-clock-status full-field">
              <small>{usesLiveClock ? 'Date and time update automatically from this Windows PC.' : 'Manual date/time selected.'}</small>
              {!usesLiveClock && <button className="secondary-button" type="button" onClick={useCurrentWindowsTime}>Use current Windows time</button>}
            </div>
            <label className="field-label">Shift<select value={form.shift} onChange={(event) => update('shift', event.target.value as CollectionForm['shift'])}><option value="MORNING">Morning</option><option value="EVENING">Evening</option></select></label>
            <label className="field-label">Milk type<select value={form.milkType} onChange={(event) => update('milkType', event.target.value)}>{(selectedCustomer ? customerMilkTypes(selectedCustomer) : [form.milkType]).map((type) => <option key={type} value={type}>{type === 'COW' ? 'Cow' : type === 'BUFFALO' ? 'Buffalo' : type}</option>)}</select></label>
            <label className="field-label">Rate basis<select value={form.rateBasis} onChange={(event) => update('rateBasis', event.target.value as CollectionForm['rateBasis'])}><option value="FAT">FAT</option><option value="SNF">SNF</option><option value="FAT_SNF">FAT + SNF</option></select><small className="field-help">Select which published chart prices this collection.</small></label>
            <div className="field-divider full-field"><span>QUALITY & QUANTITY</span></div>
            <label className="field-label">Quantity (L)<input inputMode="decimal" value={form.quantityLiters} onChange={(event) => update('quantityLiters', event.target.value)} placeholder="0.000" /></label>
            {form.rateBasis !== 'SNF' && <label className="field-label">FAT <input type="text" inputMode="decimal" value={form.fat} onChange={(event) => update('fat', event.target.value)} placeholder="0.00" /></label>}
            {form.rateBasis !== 'FAT' && <label className="field-label">SNF<input type="text" inputMode="decimal" value={form.snf} onChange={(event) => update('snf', event.target.value)} placeholder="0.00" /></label>}
            <label className="field-label">CLR <small>Optional</small><input inputMode="decimal" value={form.clr} onChange={(event) => update('clr', event.target.value)} placeholder="—" /></label>
            <div className="field-divider full-field"><span>ADJUSTMENTS</span></div>
            <label className="field-label">Bonus<input type="text" inputMode="decimal" value={form.bonus} onChange={(event) => update('bonus', event.target.value)} /></label>
            <label className="field-label">Reduction (including loan recovery)<input type="text" inputMode="decimal" value={reductionText} onChange={(event) => editTotalReduction(event.target.value)} onBlur={finishTotalReductionEdit} /><small className="field-help">Automatic loan recovery included: {formatInr(quote?.loanRecovery ?? '0.00')}</small></label>
            {['OWNER', 'MANAGER'].includes(session.role) && <label className="field-label full-field">Override loan recovery <small>Optional · audited</small><input inputMode="decimal" value={form.loanRecoveryOverride} onChange={(event) => update('loanRecoveryOverride', event.target.value)} placeholder="Leave blank to use the suggested amount" /></label>}
          </div>
          {message && <div className={`collection-message ${messageSuccess ? 'collection-message-success' : ''}`} role="status">{messageSuccess ? <Check size={15} /> : <AlertCircle size={15} />}{message}</div>}
          <div className="collection-save-row"><span>Draft auto-saves on this device</span><button className="primary-button" onClick={() => void save()} disabled={busy || !input || !quote}>{busy ? <><LoaderCircle className="spin" size={16} /> Saving…</> : <>Save collection <span>↵</span></>}</button></div>
        </section>

        <aside className="collection-calculation-card">
          <div className="calculation-heading"><span>LIVE CALCULATION</span><span className="calculation-dot" /></div>
          {quote ? <>
            <div className="calculation-rate"><span>Active rate</span><strong>₹{quote.rate}<small> / L</small></strong><small>{form.rateBasis.replace('_', ' + ')} · {quote.chartName} · v{quote.rateChartVersion}</small></div>
            <div className="calculation-lines"><div><span>Milk amount</span><strong>{formatInr(quote.grossAmount)}</strong></div><div><span>Bonus</span><strong>+ {formatInr(form.bonus || '0.00')}</strong></div><div><span>Reduction (including loan recovery)</span><strong>− {formatInr(sumMoney([form.reduction || '0.00', quote.loanRecovery]))}</strong></div></div>
            <div className="calculation-total"><span>Net payable</span><strong>{formatInr(quote.netAmount)}</strong></div>
            <div className="calculation-footnote"><Check size={14} /> Rate and amounts use the saved chart version and decimal-safe arithmetic.</div>
          </> : <div className="calculation-empty"><span className="calculation-empty-icon"><Milk size={21} /></span><strong>{quoteError ? 'Rate unavailable' : 'Ready when you are'}</strong><p className={quoteError ? 'calculation-error' : undefined}>{quoteError || 'Choose a customer, rate basis, quantity and FAT to see the exact rate and payable amount.'}</p>{quoteError && <button className="calculation-refresh" type="button" onClick={() => void refreshDairyData()} disabled={refreshingRates || !navigator.onLine}>{refreshingRates ? <><LoaderCircle size={13} className="spin" /> Refreshing dairy data…</> : <><RefreshCw size={13} /> Refresh dairy data</>}</button>}</div>}
          <div className="collection-offline-note"><span className={navigator.onLine ? 'online-dot' : 'offline-dot'} />{navigator.onLine ? 'Every save is written locally before sync.' : 'Offline mode · entries stay on this device until sync resumes.'}</div>
        </aside>
      </div>
      <MilkSalesPanel session={session} />
    </section>
  );
}
