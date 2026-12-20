import { useCallback, useEffect, useMemo, useState } from 'react';
import { Check, LoaderCircle, Milk, Printer, RefreshCw, Save, Share } from 'lucide-react';
import type { DairySession } from '@dairyflow/shared';
import type { LocalDashboardMetrics, SavedLocalSale } from '@dairyflow/database';
import type { MilkSaleReceiptModel } from '@dairyflow/printing';
import { sumMoney } from '@dairyflow/domain';
import { formatInr } from '@dairyflow/utils';
import { renderMilkSaleReceiptHtml } from '@dairyflow/printing';
import './milk-sales.css';

type MilkType = 'COW' | 'BUFFALO';
function numericReceipt(value: string) { return value.match(/-(\d{4,})$/)?.[1] ?? value; }

export function MilkSalesPanel({ session }: { session: DairySession }) {
  const [milkType, setMilkType] = useState<MilkType>('COW');
  const [quantity, setQuantity] = useState('');
  const [rate, setRate] = useState('');
  const [note, setNote] = useState('');
  const [sales, setSales] = useState<readonly SavedLocalSale[]>([]);
  const [metrics, setMetrics] = useState<LocalDashboardMetrics | null>(null);
  const [receipt, setReceipt] = useState<SavedLocalSale | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [now, setNow] = useState(() => new Date());
  const date = new Intl.DateTimeFormat('en-CA', {
    timeZone: session.dairyTimezone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(now);
  const soldLiters = useMemo(() => sales.filter((row) => !row.voidedAt)
    .reduce((total, row) => total + Number(row.quantityLiters), 0).toFixed(3), [sales]);
  const saleTotal = useMemo(() => sumMoney(sales.filter((row) => !row.voidedAt).map((row) => row.totalAmount)), [sales]);

  const refresh = useCallback(async () => {
    try {
      const [nextSales, nextMetrics] = await Promise.all([
        window.dairyFlow.local.listMilkSales(date, 200),
        window.dairyFlow.local.getDashboardMetrics(date),
      ]);
      setSales(nextSales);
      setMetrics(nextMetrics);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'The daily sales summary could not be loaded.');
    }
  }, [date]);
  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => setNow(new Date()), 30_000);
    window.addEventListener('dairyflow:data-changed', refresh);
    return () => { window.clearInterval(timer); window.removeEventListener('dairyflow:data-changed', refresh); };
  }, [refresh]);

  const makeModel = (sale: SavedLocalSale): MilkSaleReceiptModel => {
    const stamp = new Date(sale.soldAt);
    return {
      dairyName: session.dairyName, dairyCode: session.dairyCode,
      receiptNumber: numericReceipt(sale.receiptNumber),
      date: new Intl.DateTimeFormat('en-GB', {
        timeZone: session.dairyTimezone, day: '2-digit', month: '2-digit', year: 'numeric',
      }).format(stamp),
      time: new Intl.DateTimeFormat('en-IN', {
        timeZone: session.dairyTimezone, hour: '2-digit', minute: '2-digit', hour12: true,
      }).format(stamp),
      milkType: sale.milkType, quantityLiters: sale.quantityLiters,
      rate: sale.rate, totalAmount: sale.totalAmount, note: sale.note,
    };
  };

  const save = async () => {
    setError(''); setMessage('');
    if (!quantity.trim() || !rate.trim()) { setError('Enter the sale quantity and rate.'); return; }
    setBusy(true);
    try {
      const saved = await window.dairyFlow.local.saveMilkSale({
        milkType, quantityLiters: quantity.trim(), rate: rate.trim(),
        soldAt: new Date().toISOString(), note: note.trim() || null,
      });
      setReceipt(saved); setQuantity(''); setRate(''); setNote('');
      window.dispatchEvent(new Event('dairyflow:data-changed'));
      if (navigator.onLine) {
        void import('./supabase.js').then(({ supabase }) => supabase ? import('./sync-outbox.js').then(({ syncLocalOutbox }) => syncLocalOutbox(supabase)) : undefined)
          .catch(() => undefined);
      }
      setMessage('Sale saved on this device. Receipt ' + numericReceipt(saved.receiptNumber) + '.');
      await refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'The sale could not be saved.');
    } finally { setBusy(false); }
  };

  const print = async (sale: SavedLocalSale) => {
    setBusy(true); setError('');
    const sent = await window.dairyFlow.printMilkSaleReceipt(makeModel(sale)).catch(() => false);
    setMessage(sent ? 'The Marathi 79 × 150 mm sale bill was sent to the printer.' : 'Printing was cancelled or could not be completed.');
    setBusy(false);
  };
  const exportPdf = async (sale: SavedLocalSale) => {
    setBusy(true); setError('');
    const result = await window.dairyFlow.exportMilkSalePdf(makeModel(sale)).catch(() => 'FAILED' as const);
    setMessage(result === 'SAVED' ? 'The Marathi sale bill PDF was saved.' : result === 'CANCELLED' ? 'PDF save cancelled.' : 'The sale PDF could not be created.');
    setBusy(false);
  };
  const soldAt = new Intl.DateTimeFormat('en-IN', {
    timeZone: session.dairyTimezone, hour: '2-digit', minute: '2-digit', hour12: true,
  }).format(now);

  return <section className="milk-sales-panel">
    <div className="milk-sales-heading"><div><span className="eyebrow">WALK-IN SALES</span><h2>Sell milk</h2><p>Today’s collection and direct sales, kept in separate records.</p></div><button className="refresh-button" type="button" onClick={() => void refresh()} disabled={busy}><RefreshCw size={15} /> Refresh</button></div>
    <div className="milk-sales-summary">
      <article><span>Collected today</span><strong>{metrics?.totalLiters ?? '0.000'} L</strong></article>
      <article><span>Sold today</span><strong>{soldLiters} L</strong></article>
      <article><span>Sales total</span><strong>{formatInr(saleTotal)}</strong></article>
      <article><span>Sale bills</span><strong>{sales.filter((row) => !row.voidedAt).length}</strong></article>
    </div>
    <div className="milk-sales-layout">
      <div className="milk-sale-form">
        <div className="milk-type-options">{(['COW', 'BUFFALO'] as const).map((type) => <button type="button" key={type} className={milkType === type ? 'active' : ''} onClick={() => setMilkType(type)}>{type === 'COW' ? 'Cow milk' : 'Buffalo milk'}</button>)}</div>
        <div className="milk-sale-fields">
          <label>Quantity (L)<input inputMode="decimal" value={quantity} onChange={(event) => setQuantity(event.target.value)} placeholder="0.000" /></label>
          <label>Rate (₹ / L)<input inputMode="decimal" value={rate} onChange={(event) => setRate(event.target.value)} placeholder="0.00" /></label>
          <label className="sale-note-field">Note · optional<input maxLength={120} value={note} onChange={(event) => setNote(event.target.value)} placeholder="Optional note" /></label>
        </div>
        <p className="milk-sale-time">Sale date and time use this PC: {date.split('-').reverse().join('/')} · {soldAt}</p>
        {error && <div className="inline-error">{error}</div>}{message && <div className="inline-success">{message}</div>}
        <button className="primary-button milk-sale-save" disabled={busy} onClick={() => void save()}>{busy ? <LoaderCircle className="spin" size={16} /> : <Save size={16} />} Save sale and create 79 × 150 mm bill</button>
      </div>
      <div className="milk-sales-recent"><div className="milk-sales-recent-head"><h3>Recent sales</h3><span>{date.split('-').reverse().join('/')}</span></div>
        {sales.length ? sales.slice(0, 8).map((sale) => <div className="milk-sale-row" key={sale.id}>
          <div><strong>Bill #{numericReceipt(sale.receiptNumber)} · {sale.milkType === 'COW' ? 'Cow' : 'Buffalo'} · {sale.quantityLiters} L</strong><small>{new Intl.DateTimeFormat('en-IN', { timeZone: session.dairyTimezone, hour: '2-digit', minute: '2-digit', hour12: true }).format(new Date(sale.soldAt))} · ₹{sale.rate}/L</small></div><b>{formatInr(sale.totalAmount)}</b>
        </div>) : <div className="milk-sale-empty"><Milk size={20} /><span>No walk-in sales recorded today.</span></div>}
      </div>
    </div>
    {receipt && <div className="milk-sale-receipt"><div><span><Check size={15} /> Saved bill #{numericReceipt(receipt.receiptNumber)}</span><strong>{receipt.quantityLiters} L × ₹{receipt.rate} = {formatInr(receipt.totalAmount)}</strong></div><iframe title="79 by 150 millimeter milk sale receipt preview" sandbox="" srcDoc={renderMilkSaleReceiptHtml(makeModel(receipt))} /><div className="milk-sale-receipt-actions"><button className="secondary-button" onClick={() => setReceipt(null)}>Close preview</button><button className="secondary-button" disabled={busy} onClick={() => void exportPdf(receipt)}><Share size={15} /> Save PDF</button><button className="primary-button" disabled={busy} onClick={() => void print(receipt)}><Printer size={15} /> Print bill</button></div></div>}
  </section>;
}
