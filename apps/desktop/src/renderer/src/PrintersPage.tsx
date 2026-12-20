import { useEffect, useState } from 'react';
import { AlertCircle, Check, LoaderCircle, Printer, Save, TestTube2 } from 'lucide-react';

interface PrinterOption { name: string; displayName: string }
interface PrinterSettings {
  dailyReceiptPrinter: string | null;
  settlementPrinter: string | null;
  silentPrintEnabled: boolean;
}

const defaults: PrinterSettings = { dailyReceiptPrinter: null, settlementPrinter: null, silentPrintEnabled: false };

export function PrintersPage() {
  const [printers, setPrinters] = useState<readonly PrinterOption[]>([]);
  const [settings, setSettings] = useState<PrinterSettings>(defaults);
  const [savedSettings, setSavedSettings] = useState<PrinterSettings>(defaults);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState<'RECEIPT' | 'A5' | null>(null);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  async function refresh() {
    setLoading(true); setError('');
    try {
      const [available, saved] = await Promise.all([window.dairyFlow.printers.list(), window.dairyFlow.printers.getSettings()]);
      setPrinters(available); setSettings(saved); setSavedSettings(saved);
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Printer settings could not be loaded.'); }
    finally { setLoading(false); }
  }

  useEffect(() => { void refresh(); }, []);

  const save = async () => {
    setSaving(true); setError(''); setSuccess('');
    try { await window.dairyFlow.printers.saveSettings(settings); setSavedSettings(settings); setSuccess('Printer preferences saved on this device.'); }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Printer preferences could not be saved.'); }
    finally { setSaving(false); }
  };

  const testPrint = async (document: 'RECEIPT' | 'A5') => {
    setTesting(document); setError(''); setSuccess('');
    try {
      const completed = await window.dairyFlow.printers.testPrint(document);
      setSuccess(completed ? 'The test document was sent to the selected printer.' : 'The test print was cancelled or could not be completed.');
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'The printer test failed.'); }
    finally { setTesting(null); }
  };

  const printerSelect = (label: string, value: string | null, onChange: (value: string | null) => void) => <label className="field-label">{label}<select value={value ?? ''} onChange={(event) => onChange(event.target.value || null)}><option value="">System default printer</option>{value && !printers.some((printer) => printer.name === value) && <option value={value}>Unavailable · {value}</option>}{printers.map((printer) => <option value={printer.name} key={printer.name}>{printer.displayName}</option>)}</select></label>;
  const selectedPrinterUnavailable = [settings.dailyReceiptPrinter, settings.settlementPrinter]
    .some((name) => name !== null && !printers.some((printer) => printer.name === name));

  return <section className="module-page">
    <div className="collection-page-heading"><div><div className="eyebrow">DEVICE OUTPUT</div><h1>Printers</h1><p>Choose receipt and A5 printers for this Windows device.</p></div><button className="refresh-button" onClick={() => void refresh()} disabled={loading}><Printer size={14} /> Detect printers</button></div>
    {error && <div className="inline-error" role="alert"><AlertCircle size={15} />{error}</div>}
    {success && <div className="success-banner"><span><Check size={15} /></span>{success}</div>}
    <section className="panel settings-form">
      <div className="panel-heading"><div><h2>Printer preferences</h2><p>Preferences are encrypted and stored per dairy on this device.</p></div></div>
      {loading ? <div className="collection-loading"><LoaderCircle className="spin" size={18} /> Detecting Windows printers…</div> : <>
        {!printers.length && <div className="module-info"><span className="offline-dot" /> No printers were detected. Install or connect a Windows printer, then detect again.</div>}
        {selectedPrinterUnavailable && <div className="module-info"><span className="offline-dot" /> A saved printer is unavailable. Choose another printer or the system default, then save.</div>}
        <div className="settings-grid">{printerSelect('Daily receipt printer · 79 × 150 mm', settings.dailyReceiptPrinter, (dailyReceiptPrinter) => setSettings((value) => ({ ...value, dailyReceiptPrinter })))}{printerSelect('A5 settlement printer', settings.settlementPrinter, (settlementPrinter) => setSettings((value) => ({ ...value, settlementPrinter })))}</div>
        <label className="settings-toggle"><input type="checkbox" checked={settings.silentPrintEnabled} onChange={(event) => setSettings((value) => ({ ...value, silentPrintEnabled: event.target.checked }))} /><span><strong>Enable silent printing</strong><small>Send jobs directly to the selected printer without opening a print dialog.</small></span></label>
        <div className="module-dialog-actions"><button className="primary-button" onClick={() => void save()} disabled={saving}>{saving ? <LoaderCircle className="spin" size={15} /> : <Save size={15} />}{saving ? 'Saving…' : 'Save preferences'}</button></div>
      </>}
    </section>
    <section className="panel settings-form printer-test-panel">
      <div className="panel-heading"><div><h2><TestTube2 size={16} /> Test print</h2><p>Prints a fixed test label or A5 page; it contains no customer data.</p></div></div>
      <div className="printer-test-actions"><button className="secondary-button" onClick={() => void testPrint('RECEIPT')} disabled={loading || testing !== null || !printers.length || selectedPrinterUnavailable || JSON.stringify(settings) !== JSON.stringify(savedSettings)}>{testing === 'RECEIPT' ? <LoaderCircle className="spin" size={15} /> : <Printer size={15} />} Test daily receipt</button><button className="secondary-button" onClick={() => void testPrint('A5')} disabled={loading || testing !== null || !printers.length || selectedPrinterUnavailable || JSON.stringify(settings) !== JSON.stringify(savedSettings)}>{testing === 'A5' ? <LoaderCircle className="spin" size={15} /> : <Printer size={15} />} Test A5 page</button></div>
      <p className="settings-help">Save preference changes before testing. With silent printing off, Electron opens the regular Windows print dialog. With it on, the test goes to the saved printer.</p>
    </section>
  </section>;
}
