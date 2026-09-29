import { useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { AlertCircle, Check, Download, LoaderCircle, Milk, Printer, Search, X } from 'lucide-react';
import { formatInr, dairyLocalDate, dairyLocalTime } from '@dairyflow/utils';
import { collectionDraftStorageSchema, localCollectionInputSchema } from '@dairyflow/validation';
import type { DairySession } from '@dairyflow/shared';
import type { LocalCollectionQuote, LocalCustomerSearchResult, SavedLocalCollection } from '@dairyflow/database';
import type { DailyReceiptModel } from '@dairyflow/printing';
import { renderDailyReceiptHtml } from '@dairyflow/printing';
import { supabase } from './supabase.js';
import { syncLocalOutbox } from './sync-outbox.js';

type CollectionForm = ReturnType<typeof collectionDraftStorageSchema.parse>;

function makeEmptyForm(timezone = 'Asia/Kolkata'): CollectionForm {
  const hour = Number(dairyLocalTime(new Date(), timezone).slice(0, 2));
  return {
    customerId: null,
    customerSearch: '',
    collectionDate: dairyLocalDate(new Date(), timezone),
    collectionTime: dairyLocalTime(new Date(), timezone),
    shift: hour < 12 ? 'MORNING' : 'EVENING',
    milkType: 'COW',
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
    quantityLiters: form.quantityLiters,
    fat: form.fat,
    snf: form.snf.trim() || null,
    clr: form.clr.trim() || null,
    bonus: form.bonus,
    reduction: form.reduction,
    otherAdjustment: form.otherAdjustment,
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
  const [form, setForm] = useState<CollectionForm>(() => makeEmptyForm(session.dairyTimezone));
  const [deviceId, setDeviceId] = useState('');
  const [ready, setReady] = useState(false);
  const [customers, setCustomers] = useState<readonly LocalCustomerSearchResult[]>([]);
  const [selectedCustomer, setSelectedCustomer] = useState<LocalCustomerSearchResult | null>(null);
  const [quote, setQuote] = useState<LocalCollectionQuote | null>(null);
  const [quoteError, setQuoteError] = useState('');
  const [receipt, setReceipt] = useState<SavedLocalCollection | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [printMessage, setPrintMessage] = useState('');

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
      if (parsedDraft.success) setForm(parsedDraft.data);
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
    if (!ready || receipt) return;
    const timer = window.setTimeout(() => {
      void window.dairyFlow.local.saveDraft(session.userId, form).catch(() => {
        setMessage('This draft could not be saved. Check local storage before continuing.');
      });
    }, 350);
    return () => window.clearTimeout(timer);
  }, [form, ready, receipt, session.userId]);

  useEffect(() => {
    const query = form.customerSearch.trim();
    if (!ready || query.length < 1) { setCustomers([]); return; }
    const timer = window.setTimeout(() => {
      void window.dairyFlow.local.searchCustomers(query).then(setCustomers).catch(() => setCustomers([]));
    }, 180);
    return () => window.clearTimeout(timer);
  }, [form.customerSearch, ready]);

  const input = useMemo(() => {
    if (!deviceId || !form.customerId) return null;
    const result = buildInput(form, session, deviceId);
    return result.success ? result.data : null;
  }, [deviceId, form, session]);

  useEffect(() => {
    setQuote(null);
    setQuoteError('');
    if (!input || !form.quantityLiters || !form.fat) return;
    const timer = window.setTimeout(() => {
      void window.dairyFlow.local.quoteCollection(input).then((result) => {
        setQuote(result);
        setQuoteError('');
      }).catch((error: unknown) => {
        setQuote(null);
        setQuoteError(error instanceof Error ? error.message : 'Unable to calculate this collection');
      });
    }, 220);
    return () => window.clearTimeout(timer);
  }, [form.fat, form.snf, form.clr, form.quantityLiters, form.collectionDate, form.collectionTime, form.shift, form.milkType, form.bonus, form.reduction, form.loanRecoveryOverride, form.otherAdjustment, input]);

  const update = <K extends keyof CollectionForm>(key: K, value: CollectionForm[K]) => {
    setForm((current) => ({ ...current, [key]: value }));
    setMessage('');
  };

  const selectCustomer = (customer: LocalCustomerSearchResult) => {
    setSelectedCustomer(customer);
    setForm((current) => ({
      ...current,
      customerId: customer.id,
      customerSearch: `${customer.customer_code} · ${customer.name}`,
      milkType: customer.milk_type,
    }));
  };

  const save = async () => {
    if (!input || !quote) {
      setMessage(quoteError || 'Choose a customer and enter a valid quantity and FAT value.');
      return;
    }
    setBusy(true);
    setMessage('');
    try {
      const saved = await window.dairyFlow.local.saveCollection(input);
      setReceipt(saved);
      setForm(makeEmptyForm(session.dairyTimezone));
      setSelectedCustomer(null);
      void queryClient.invalidateQueries({ queryKey: ['dashboard', session.dairyId] });
      setMessage('Saved on this device.');
      if (supabase && navigator.onLine) {
        void syncLocalOutbox(supabase).catch(() => undefined);
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'The collection could not be saved locally.');
    } finally {
      setBusy(false);
    }
  };

  const receiptModel: DailyReceiptModel | null = receipt ? {
    dairyName: session.dairyName,
    dairyCode: session.dairyCode,
    date: receipt.collectionDate.split('-').reverse().join('/'),
    time: receipt.collectionTime,
    receiptNumber: receipt.receiptNumber,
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
    reduction: receipt.reduction,
    loanRecovery: receipt.loanRecovery,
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
              <iframe title="2 inch by 2 inch receipt preview" className="receipt-preview" sandbox="" srcDoc={renderDailyReceiptHtml(receiptModel)} />
              <div className="receipt-summary"><span>Receipt number<strong>{receipt.receiptNumber}</strong></span><span>Net payable<strong>{formatInr(receipt.netAmount)}</strong></span><span>Sync status<strong className="sync-pending-label">{receipt.syncStatus}</strong></span></div>
            </div>
            <div className="receipt-dialog-actions"><button className="secondary-button" onClick={() => { setReceipt(null); setMessage(''); window.setTimeout(() => searchRef.current?.focus(), 50); }}>Close and enter next</button><button className="secondary-button" onClick={() => void exportPdf()}><Download size={15} /> Save PDF</button><button className="primary-button" onClick={() => void print()}><Printer size={16} /> Print receipt</button></div>
            {printMessage && <div className="receipt-print-message">{printMessage}</div>}
          </div>
        </div>
      ) : null}

      <div className="collection-grid">
        <section className="collection-form-card">
          <div className="collection-section-title"><div className="section-icon blue"><Milk size={17} /></div><div><h2>Collection details</h2><p>{session.dairyName} · {session.dairyCode}</p></div></div>
          <div className="collection-fields">
            <label className="field-label full-field">Customer search
              <div className="customer-search-wrap"><Search size={16} /><input ref={searchRef} value={form.customerSearch} onChange={(event) => { setSelectedCustomer(null); update('customerId', null); update('customerSearch', event.target.value); }} placeholder="Code, name or mobile" autoComplete="off" /><kbd>Enter</kbd></div>
              {customers.length > 0 && !selectedCustomer && form.customerSearch.trim() && <div className="customer-results">{customers.slice(0, 8).map((customer) => <button key={customer.id} type="button" onClick={() => selectCustomer(customer)}><strong>{customer.customer_code}</strong><span>{customer.name}</span><small>{customer.mobile ?? customer.milk_type}</small></button>)}</div>}
              {!form.customerSearch.trim() && <small className="field-help">Search cached customers by code, name or mobile.</small>}
              {form.customerSearch.trim() && customers.length === 0 && !selectedCustomer && <small className="field-help">No matching customer in the local dairy list.</small>}
            </label>
            <label className="field-label">Collection date<input type="date" value={form.collectionDate} onChange={(event) => update('collectionDate', event.target.value)} /></label>
            <label className="field-label">Time<input type="time" value={form.collectionTime} onChange={(event) => update('collectionTime', event.target.value)} /></label>
            <label className="field-label">Shift<select value={form.shift} onChange={(event) => update('shift', event.target.value as CollectionForm['shift'])}><option value="MORNING">Morning</option><option value="EVENING">Evening</option></select></label>
            <label className="field-label">Milk type<select value={form.milkType} onChange={(event) => update('milkType', event.target.value)}>{['COW', 'BUFFALO', form.milkType].filter((value, index, values) => values.indexOf(value) === index).map((type) => <option key={type} value={type}>{type === 'COW' ? 'Cow' : type === 'BUFFALO' ? 'Buffalo' : type}</option>)}</select></label>
            <div className="field-divider full-field"><span>QUALITY & QUANTITY</span></div>
            <label className="field-label">Quantity <small>L</small><input inputMode="decimal" value={form.quantityLiters} onChange={(event) => update('quantityLiters', event.target.value)} placeholder="0.000" /></label>
            <label className="field-label">FAT <input inputMode="decimal" value={form.fat} onChange={(event) => update('fat', event.target.value)} placeholder="0.00" /></label>
            <label className="field-label">SNF <small>Optional</small><input inputMode="decimal" value={form.snf} onChange={(event) => update('snf', event.target.value)} placeholder="—" /></label>
            <label className="field-label">CLR <small>Optional</small><input inputMode="decimal" value={form.clr} onChange={(event) => update('clr', event.target.value)} placeholder="—" /></label>
            <div className="field-divider full-field"><span>ADJUSTMENTS</span></div>
            <label className="field-label">Bonus<input inputMode="decimal" value={form.bonus} onChange={(event) => update('bonus', event.target.value)} /></label>
            <label className="field-label">Reduction<input inputMode="decimal" value={form.reduction} onChange={(event) => update('reduction', event.target.value)} /></label>
            <label className="field-label">Loan recovery<input readOnly value={quote?.loanRecovery ?? '—'} /><small className="field-help">Suggested from the local loan ledger</small></label>
            <label className="field-label">Other adjustment<input inputMode="decimal" value={form.otherAdjustment} onChange={(event) => update('otherAdjustment', event.target.value)} /><small className="field-help">Use a minus sign for a deduction</small></label>
            {['OWNER', 'MANAGER'].includes(session.role) && <label className="field-label full-field">Override loan recovery <small>Optional · audited</small><input inputMode="decimal" value={form.loanRecoveryOverride} onChange={(event) => update('loanRecoveryOverride', event.target.value)} placeholder="Leave blank to use the suggested amount" /></label>}
          </div>
          {message && <div className="collection-message" role="status"><AlertCircle size={15} />{message}</div>}
          <div className="collection-save-row"><span>Draft auto-saves on this device</span><button className="primary-button" onClick={() => void save()} disabled={busy || !input || !quote}>{busy ? <><LoaderCircle className="spin" size={16} /> Saving…</> : <>Save collection <span>↵</span></>}</button></div>
        </section>

        <aside className="collection-calculation-card">
          <div className="calculation-heading"><span>LIVE CALCULATION</span><span className="calculation-dot" /></div>
          {quote ? <>
            <div className="calculation-rate"><span>Active rate</span><strong>₹{quote.rate}<small> / L</small></strong><small>{quote.chartName} · v{quote.rateChartVersion}</small></div>
            <div className="calculation-lines"><div><span>Milk amount</span><strong>{formatInr(quote.grossAmount)}</strong></div><div><span>Bonus</span><strong>+ {formatInr(form.bonus || '0.00')}</strong></div><div><span>Reduction</span><strong>− {formatInr(form.reduction || '0.00')}</strong></div><div><span>Loan recovery</span><strong>− {formatInr(quote.loanRecovery)}</strong></div><div><span>Other adjustment</span><strong>{formatInr(form.otherAdjustment || '0.00')}</strong></div></div>
            <div className="calculation-total"><span>Net payable</span><strong>{formatInr(quote.netAmount)}</strong></div>
            <div className="calculation-footnote"><Check size={14} /> Rate and amounts use the saved chart version and decimal-safe arithmetic.</div>
          </> : <div className="calculation-empty"><span className="calculation-empty-icon"><Milk size={21} /></span><strong>{quoteError ? 'Rate unavailable' : 'Ready when you are'}</strong><p>{quoteError || 'Choose a customer, then enter quantity and FAT to see the exact rate and payable amount.'}</p></div>}
          {quoteError && <div className="inline-error collection-quote-error">{quoteError}</div>}
          <div className="collection-offline-note"><span className={navigator.onLine ? 'online-dot' : 'offline-dot'} />{navigator.onLine ? 'Every save is written locally before sync.' : 'Offline mode · entries stay on this device until sync resumes.'}</div>
        </aside>
      </div>
    </section>
  );
}
