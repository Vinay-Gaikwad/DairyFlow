import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { AlertCircle, Download, LoaderCircle, Printer, Search, X } from 'lucide-react';
import { displayReceiptNumber, formatInr } from '@dairyflow/utils';
import { sumMoney } from '@dairyflow/domain';
import type { DairySession } from '@dairyflow/shared';
import type { SavedLocalCollection } from '@dairyflow/database';
import type { DailyReceiptModel } from '@dairyflow/printing';
import { renderDailyReceiptHtml } from '@dairyflow/printing';
import { parseCollectionVoidResponse } from './collection-void.js';
import { supabase } from './supabase.js';

const pageSize = 100;

export function CollectionRecords({ session }: { session: DairySession }) {
  const queryClient = useQueryClient();
  const [rows, setRows] = useState<readonly SavedLocalCollection[]>([]);
  const [searchBy, setSearchBy] = useState<'customer' | 'date'>('customer');
  const [customerCodeQuery, setCustomerCodeQuery] = useState('');
  const [dateQuery, setDateQuery] = useState('');
  const [selected, setSelected] = useState<SavedLocalCollection | null>(null);
  const [offset, setOffset] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [printMessage, setPrintMessage] = useState('');
  const [voidReason, setVoidReason] = useState('');
  const [voiding, setVoiding] = useState(false);
  const canVoid = session.role === 'OWNER' || session.role === 'MANAGER';

  const loadFirstPage = async () => {
    setLoading(true);
    setError('');
    try {
      const filters = searchBy === 'customer' ? { customerCode: customerCodeQuery } : { collectionDate: dateQuery };
      const result = await window.dairyFlow.local.listCollections(pageSize, 0, filters);
      setRows(result);
      setOffset(result.length);
      setHasMore(result.length === pageSize);
    } catch {
      setError('Unable to read local collection records.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const timer = window.setTimeout(() => void loadFirstPage(), 120);
    return () => window.clearTimeout(timer);
  }, [searchBy, customerCodeQuery, dateQuery]);

  useEffect(() => {
    const refresh = () => { void loadFirstPage(); };
    window.addEventListener('dairyflow:data-changed', refresh);
    return () => window.removeEventListener('dairyflow:data-changed', refresh);
  }, [searchBy, customerCodeQuery, dateQuery]);

  const visible = rows;

  const loadMore = async () => {
    if (loading || !hasMore) return;
    setLoading(true);
    try {
      const filters = searchBy === 'customer' ? { customerCode: customerCodeQuery } : { collectionDate: dateQuery };
      const nextRows = await window.dairyFlow.local.listCollections(pageSize, offset, filters);
      setRows((current) => [...current, ...nextRows]);
      setOffset((current) => current + nextRows.length);
      setHasMore(nextRows.length === pageSize);
    } catch {
      setError('Unable to load the next collection page.');
    } finally {
      setLoading(false);
    }
  };

  const model: DailyReceiptModel | null = selected ? {
    dairyName: session.dairyName,
    dairyCode: session.dairyCode,
    date: selected.collectionDate.split('-').reverse().join('/'),
    time: selected.collectionTime,
    receiptNumber: displayReceiptNumber(selected.receiptNumber),
    customerCode: selected.customerCode,
    customerName: selected.customerName,
    shift: selected.shift === 'MORNING' ? 'Morning' : 'Evening',
    milkType: selected.milkType,
    quantityLiters: selected.quantityLiters,
    fat: selected.fat,
    snf: selected.snf,
    clr: selected.clr,
    rate: selected.rate,
    grossAmount: selected.grossAmount,
    reduction: sumMoney([selected.reduction, selected.loanRecovery]),
    loanRecovery: '0.00',
    bonus: selected.bonus,
    netAmount: selected.netAmount,
    footerMessage: session.dairyFooterMessage || 'Thank you',
  } : null;

  const print = async () => {
    if (!model || selected?.voidedAt) return;
    const success = await window.dairyFlow.printDailyReceipt(model).catch(() => false);
    setPrintMessage(success ? 'Print dialog closed.' : 'No printer completed this job.');
  };

  const exportPdf = async () => {
    if (!model || selected?.voidedAt) return;
    const result = await window.dairyFlow.exportDailyReceiptPdf(model).catch(() => 'FAILED' as const);
    setPrintMessage(result === 'SAVED' ? 'Receipt PDF saved.' : result === 'CANCELLED' ? 'PDF save cancelled.' : 'Receipt PDF could not be saved.');
  };

  const voidCollection = async () => {
    if (!selected || !canVoid || selected.syncStatus !== 'SYNCED' || selected.voidedAt || voiding) return;
    const reason = voidReason.trim();
    if (reason.length < 3 || reason.length > 500) { setError('Enter a void reason between 3 and 500 characters.'); return; }
    if (!supabase || !navigator.onLine) { setError('Connect to the dairy server before voiding a financial record.'); return; }
    if (!window.confirm('Void this collection? The server will keep and audit the record. Collections included in a finalized settlement cannot be voided.')) return;

    setVoiding(true); setError(''); setPrintMessage('');
    try {
      const { data, error: voidError } = await supabase.rpc('void_milk_collection', {
        p_dairy_id: session.dairyId, p_collection_id: selected.id, p_reason: reason,
      });
      if (voidError) {
        if (voidError.code === '42501') throw new Error('Only a dairy owner or manager can void collections.');
        if (voidError.code === '22023' && voidError.message.toLowerCase().includes('finalized')) throw new Error('This collection belongs to a finalized settlement and cannot be voided.');
        throw new Error('The server could not void this collection. Check its status and reason.');
      }
      const localSnapshot = parseCollectionVoidResponse(data, selected.id, session.dairyId, reason);
      const saved = await window.dairyFlow.local.applyCollectionVoid(localSnapshot);
      if (!saved) throw new Error('The server voided this collection, but its local cache could not be updated. Refresh collection records before continuing.');
      const updated = { ...selected, voidedAt: localSnapshot.voidedAt };
      setRows((current) => current.map((row) => row.id === selected.id ? { ...row, voidedAt: localSnapshot.voidedAt } : row));
      setSelected(updated);
      setVoidReason('');
      setPrintMessage('Collection voided and audited on the server. Any affected draft statement was refreshed.');
      await queryClient.invalidateQueries({ queryKey: ['dashboard', session.dairyId] });
      window.dispatchEvent(new Event('dairyflow:data-changed'));
    } catch (reasonError) {
      setError(reasonError instanceof Error ? reasonError.message : 'The collection could not be voided.');
    } finally { setVoiding(false); }
  };

  return (
    <section className="module-page">
      <div className="collection-page-heading"><div><div className="eyebrow">MILK OPERATIONS</div><h1>Collection records</h1><p>Find saved collections by customer number or collection date.</p></div><div className="record-search-controls"><label className="field-label">Search by<select value={searchBy} onChange={(event) => setSearchBy(event.target.value as 'customer' | 'date')}><option value="customer">Customer number</option><option value="date">Date</option></select></label>{searchBy === 'customer' ? <label className="module-search wide-search"><Search size={15} /><input value={customerCodeQuery} onChange={(event) => setCustomerCodeQuery(event.target.value)} placeholder="Customer number" aria-label="Search by customer number" /></label> : <label className="field-label">Collection date<input type="date" value={dateQuery} onChange={(event) => setDateQuery(event.target.value)} /></label>}<button className="secondary-button" onClick={() => void loadFirstPage()} disabled={loading}><Search size={14} /> Search</button></div></div>
      {error && <div className="inline-error" role="alert"><AlertCircle size={15} />{error}</div>}
      <section className="panel module-panel">
        <div className="panel-heading"><div><h2>Daily collection records</h2><p>{rows.length} local entries loaded</p></div></div>
        {loading && rows.length === 0 ? <div className="collection-loading"><LoaderCircle className="spin" size={19} /> Loading local records…</div> : visible.length ? <div className="module-table-wrap"><table className="module-table collection-records-table"><thead><tr><th>Date / time</th><th>Receipt</th><th>Customer</th><th>Shift</th><th>Milk</th><th>Qty</th><th>FAT</th><th>Rate</th><th>Net</th><th /></tr></thead><tbody>{visible.map((row) => <tr key={row.id}><td>{row.collectionDate.split('-').reverse().join('/')}<small>{displayCollectionTime(row.collectionTime)}</small></td><td className="customer-code-cell">{displayReceiptNumber(row.receiptNumber)}</td><td>{row.customerCode}<small>{row.customerName}</small></td><td>{row.shift === 'MORNING' ? 'Morning' : 'Evening'}</td><td>{row.milkType}</td><td>{row.quantityLiters} L</td><td>{row.fat}</td><td>₹{row.rate}</td><td className="amount-cell">{formatInr(row.netAmount)}</td><td><button className="table-action" onClick={() => { setSelected(row); setVoidReason(''); setPrintMessage(''); setError(''); }} aria-label={`View and print receipt ${displayReceiptNumber(row.receiptNumber)}`}><Printer size={15} /></button></td></tr>)}</tbody></table></div> : <div className="empty-state"><span className="empty-icon"><Search size={19} /></span><strong>{customerCodeQuery || dateQuery ? 'No matching records' : 'No collection records yet'}</strong><p>{customerCodeQuery || dateQuery ? 'Try another customer number or collection date.' : 'Collections saved on this device will appear here.'}</p></div>}
        {hasMore && <div className="pagination-row"><span>Showing {rows.length} recent records</span><button className="secondary-button" onClick={() => void loadMore()} disabled={loading}>{loading ? 'Loading…' : 'Load more'}</button></div>}
      </section>
      {selected && model && <div className="receipt-dialog" role="dialog" aria-modal="true" aria-label="Collection receipt"><div className="receipt-dialog-card"><div className="receipt-dialog-head"><div><h2>{selected.voidedAt ? 'Voided collection receipt' : 'Collection receipt'}</h2><p>{displayReceiptNumber(selected.receiptNumber)}</p></div><button className="icon-button" onClick={() => setSelected(null)} aria-label="Close receipt"><X size={17} /></button></div><div className="receipt-dialog-body"><iframe title="79 by 150 millimeter receipt preview" className="receipt-preview" sandbox="" srcDoc={renderDailyReceiptHtml(model)} /><div className="receipt-summary"><span>Customer<strong>{selected.customerName}</strong></span><span>Net payable<strong>{formatInr(selected.netAmount)}</strong></span></div></div>{canVoid && !selected.voidedAt && <div className="collection-void-controls"><label className="field-label">Void reason<textarea rows={2} maxLength={500} value={voidReason} onChange={(event) => setVoidReason(event.target.value)} placeholder="Explain why this collection should be voided" disabled={voiding || selected.syncStatus !== 'SYNCED'} /></label><div className="module-dialog-actions"><span className="muted-copy">Only synced records can be voided. Finalized bills are protected.</span><button className="danger-button" onClick={() => void voidCollection()} disabled={voiding || selected.syncStatus !== 'SYNCED' || !navigator.onLine}>{voiding ? <LoaderCircle className="spin" size={15} /> : null}{voiding ? 'Voiding…' : 'Void collection'}</button></div></div>}<div className="receipt-dialog-actions"><button className="secondary-button" onClick={() => setSelected(null)}>Close</button><button className="secondary-button" disabled={Boolean(selected.voidedAt)} onClick={() => void exportPdf()}><Download size={15} /> Save PDF</button><button className="primary-button" disabled={Boolean(selected.voidedAt)} onClick={() => void print()}><Printer size={16} /> Print receipt</button></div>{printMessage && <div className="receipt-print-message">{printMessage}</div>}</div></div>}
    </section>
  );
}

function displayCollectionTime(value: string): string {
  const [hourText = '00', minute = '00'] = value.split(':');
  const hour = Number(hourText);
  if (hour < 0 || hour > 23) return value;
  return `${String(hour % 12 || 12).padStart(2, '0')}:${minute} ${hour < 12 ? 'AM' : 'PM'}`;
}
