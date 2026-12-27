export interface DailyReceiptModel {
  dairyName: string;
  dairyCode: string;
  date: string;
  time: string;
  receiptNumber: string;
  customerCode: string;
  customerName: string;
  shift: string;
  milkType: string;
  quantityLiters: string;
  fat: string;
  snf: string | null;
  clr: string | null;
  rate: string;
  grossAmount: string;
  reduction: string;
  loanRecovery: string;
  bonus: string;
  netAmount: string;
  footerMessage: string;
}

export interface MilkSaleReceiptModel {
  dairyName: string;
  dairyCode: string;
  receiptNumber: string;
  date: string;
  time: string;
  milkType: 'COW' | 'BUFFALO';
  quantityLiters: string;
  rate: string;
  totalAmount: string;
  note: string | null;
}

export interface SettlementStatementLine {
  date: string;
  shift: string;
  milkType: string;
  quantityLiters: string;
  fat: string;
  snf: string | null;
  clr: string | null;
  rate: string;
  grossAmount: string;
  reduction: string;
  bonus: string;
  note: string | null;
  netAmount: string;
}

export interface SettlementStatementModel {
  dairyName: string;
  dairyCode: string;
  billNumber: string;
  customerCode: string;
  customerName: string;
  customerAddress: string | null;
  customerMobile: string | null;
  startsOn: string;
  endsOn: string;
  generatedAt: string;
  totalLiters: string;
  grossAmount: string;
  bonus: string;
  reductions: string;
  loanRecovery: string;
  otherAdjustment: string;
  netPayable: string;
  previousBalance: string;
  paymentsReceived: string;
  balanceDue: string;
  lines: readonly SettlementStatementLine[];
  footerMessage: string;
}

/** A4 landscape gives the morning and evening columns room to remain legible. */
export function settlementStatementPageSize(model: SettlementStatementModel): { width: number; height: number } {
  void model;
  return { width: 297_000, height: 210_000 };
}

export interface CollectionReportPdfRow {
  receiptNumber: string;
  date: string;
  time: string;
  customerCode: string;
  customerName: string;
  shift: string;
  milkType: string;
  quantityLiters: string;
  fat: string;
  snf: string | null;
  clr: string | null;
  rate: string;
  grossAmount: string;
  bonus: string;
  reduction: string;
  netAmount: string;
}

export interface CollectionReportPdfModel {
  dairyName: string;
  dairyCode: string;
  periodLabel: string;
  startsOn: string;
  endsOn: string;
  generatedAt: string;
  rows: readonly CollectionReportPdfRow[];
  totalLiters: string;
  grossAmount: string;
  bonus: string;
  reduction: string;
  netAmount: string;
}

export interface LoanStatusPdfEntry {
  kind: string;
  date: string;
  amount: string;
  note: string | null;
}

export interface LoanStatusPdfModel {
  dairyName: string;
  dairyCode: string;
  loanCode: string;
  customerCode: string;
  customerName: string;
  mobile: string | null;
  principalAmount: string;
  outstanding: string;
  reductionPerCollection: string;
  startedOn: string;
  estimatedEndOn: string | null;
  status: string;
  generatedAt: string;
  entries: readonly LoanStatusPdfEntry[];
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => {
    switch (character) {
      case '&':
        return '&amp;';
      case '<':
        return '&lt;';
      case '>':
        return '&gt;';
      case '"':
        return '&quot;';
      default:
        return '&#39;';
    }
  });
}

/** Receipt paper size in microns. */
export const RECEIPT_PAGE_SIZE = { width: 75_000, height: 90_000 } as const;

// Set the size before handing HTML to a print service. Android's print WebView
// does not enable JavaScript. Allow extra room for Devanagari and wrapped values.
function receiptFontSize(values: (string | null)[], baseLines: number): number {
  const extraLines = values.reduce<number>((sum, value) => sum + Math.max(0, Math.ceil((value?.length ?? 0) / 22) - 1), 0);
  const size = Math.min(9, 9 * Math.sqrt(20 / (baseLines + extraLines)));
  if (size < 4) throw new Error('Receipt text is too long for one 75 × 90 mm page. Shorten the name or note.');
  return size;
}

export function renderDailyReceiptHtml(model: DailyReceiptModel): string {
  const text = (value: string | null) => escapeHtml(value ?? '—');
  const line = (label: string, value: string | null) =>
    `<div class="line"><span>${escapeHtml(label)}</span><strong>${text(value)}</strong></div>`;

  return `<!doctype html>
<html lang="mr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>दूध पावती ${text(model.receiptNumber)}</title>
<style>
@page{size:75mm 90mm;margin:0}
*{box-sizing:border-box}html,body{margin:0;padding:0;width:75mm;height:90mm;overflow:hidden;font-family:"Nirmala UI","Noto Sans Devanagari",Mangal,Arial,sans-serif;color:#111}
.receipt{width:75mm;height:90mm;margin:0;padding:0;overflow:hidden;font-size:${receiptFontSize([model.customerName, model.receiptNumber, model.footerMessage, model.netAmount, model.grossAmount], 13)}pt;line-height:1.3}.rule{border-top:1px dashed #333;margin:2px 0}
.line{display:flex;justify-content:space-between;gap:3px;white-space:normal;overflow-wrap:anywhere}.line span{font-weight:700;min-width:0}.line strong{font-weight:700;text-align:right;max-width:68%;min-width:0;overflow-wrap:anywhere}
.net{font-size:1em;font-weight:700}.footer{text-align:center;font-size:.67em;margin-top:3px;overflow-wrap:anywhere}
.receipt{padding:4mm 5.5mm}.heading{text-align:center;font-size:1.2em;font-weight:700;margin:0 0 1.5mm}.line{padding:.35mm 0}.footer,.foot{font-size:.9em;margin-top:1mm}
@media screen{body{min-height:0;background:#fff}.receipt{min-height:0}}
</style></head><body><main class="receipt"><div class="heading">${text(model.dairyName)}</div>
${line('दिनांक / वेळ', `${model.date} ${model.time}`)}${line('पावती क्रमांक', model.receiptNumber)}
${line('ग्राहक', `${model.customerCode} ${model.customerName}`)}${line('पाळी / दूध', `${model.shift === 'Morning' ? 'सकाळ' : model.shift === 'Evening' ? 'संध्याकाळ' : model.shift} / ${model.milkType === 'Cow' ? 'गायीचे दूध' : model.milkType === 'Buffalo' ? 'म्हशीचे दूध' : model.milkType}`)}
<div class="rule"></div>${line('प्रमाण (लि.)', model.quantityLiters)}${line('फॅट / SNF / CLR', `${model.fat} / ${model.snf ?? '—'} / ${model.clr ?? '—'}`)}
${line('दर', model.rate)}${line('एकूण रक्कम', model.grossAmount)}${line('कपात', model.reduction)}
${line('बोनस', model.bonus)}
<div class="rule"></div><div class="line net"><span>निव्वळ रक्कम</span><strong>${text(model.netAmount)}</strong></div>
<div class="footer">${text(model.footerMessage)}</div></main></body></html>`;
}

export function renderMilkSaleReceiptHtml(model: MilkSaleReceiptModel): string {
  const text = (value: string | null) => escapeHtml(value ?? '—');
  const line = (label: string, value: string | null) =>
    `<div class="line"><span>${escapeHtml(label)}</span><strong>${text(value)}</strong></div>`;
  const milkName = model.milkType === 'COW' ? 'गायीचे दूध' : 'म्हशीचे दूध';
  return `<!doctype html><html lang="mr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>विक्री पावती ${text(model.receiptNumber)}</title>
<style>
@page{size:75mm 90mm;margin:0}*{box-sizing:border-box}html,body{margin:0;padding:0;width:75mm;height:90mm;overflow:hidden;font-family:"Nirmala UI","Noto Sans Devanagari",Mangal,Arial,sans-serif;color:#111}
.receipt{width:75mm;height:90mm;margin:0;padding:0;overflow:hidden;font-size:${receiptFontSize([model.receiptNumber, model.note, model.totalAmount], 8)}pt;line-height:1.3}.rule{border-top:1px dashed #333;margin:3px 0}
.line{display:flex;justify-content:space-between;gap:4px;margin:2px 0;overflow-wrap:anywhere}.line span{color:#111;font-weight:700;min-width:0}.line strong{text-align:right;font-weight:700;min-width:0;max-width:68%;overflow-wrap:anywhere}
.total{font-size:1em;font-weight:700}.foot{text-align:center;font-size:.67em;margin-top:4px;font-weight:700}
.receipt{padding:4mm 5.5mm}.heading{text-align:center;font-size:1.2em;font-weight:700;margin:0 0 1.5mm}.line{padding:.35mm 0;margin:0}.foot{font-size:.9em;margin-top:1mm}
@media screen{body{min-height:0;background:#fff}.receipt{min-height:0}}
</style></head><body><main class="receipt"><div class="heading">${text(model.dairyName)}</div>
${line('दिनांक / वेळ', `${model.date} · ${model.time}`)}${line('पावती क्रमांक', model.receiptNumber)}
${line('दूध', milkName)}${line('प्रमाण (लिटर)', model.quantityLiters)}${line('दर (₹ / लिटर)', model.rate)}
<div class="rule"></div><div class="line total"><span>एकूण रक्कम</span><strong>${text(model.totalAmount)}</strong></div>
${model.note ? `<div class="rule"></div>${line('नोंद', model.note)}` : ''}
<div class="foot">विक्रीबद्दल धन्यवाद</div></main></body></html>`;
}

export function renderSettlementStatementHtml(model: SettlementStatementModel): string {
  const text = (value: string | null) => escapeHtml(value ?? '—');
  const productName = (value: string) => value === 'COW' ? 'गायीचे दूध' : value === 'BUFFALO' ? 'म्हशीचे दूध' : value;
  const grouped = new Map<string, { date: string; milk: string; morning?: SettlementStatementLine; evening?: SettlementStatementLine }>();
  for (const line of model.lines) {
    const key = `${line.date}|${line.milkType}`;
    const row = grouped.get(key) ?? { date: line.date, milk: line.milkType };
    if (line.shift === 'MORNING' || line.shift === 'Morning') row.morning = line;
    else row.evening = line;
    grouped.set(key, row);
  }
  const slot = (line?: SettlementStatementLine) => line
    ? [line.quantityLiters, line.fat, line.snf ?? '—', line.clr ?? '—', line.rate, line.grossAmount,
      line.reduction, line.bonus, line.note ?? '—']
    : Array.from({ length: 9 }, () => '—');
  const rows = [...grouped.values()].map((row) => `<tr><td>${text(row.date)}</td><td>${text(productName(row.milk))}</td>${[...slot(row.morning), ...slot(row.evening)].map((value, index) => `<td class="${index % 9 === 0 || [4,5,6,7,13,14,15,16].includes(index) ? 'numeric' : ''}">${text(value)}</td>`).join('')}</tr>`).join('');
  const aggregate = (shift: 'MORNING' | 'EVENING') => {
    const lines = model.lines.filter((line) => shift === 'MORNING'
      ? line.shift === 'MORNING' || line.shift === 'Morning'
      : line.shift !== 'MORNING' && line.shift !== 'Morning');
    const sum = (key: 'quantityLiters' | 'grossAmount' | 'reduction' | 'bonus') => lines.reduce((total, line) => total + Number(line[key] || 0), 0);
    const average = (key: 'fat' | 'snf' | 'clr' | 'rate') => {
      const values = lines.map((line) => Number(line[key] ?? '')).filter((value) => Number.isFinite(value) && value > 0);
      return values.length ? (values.reduce((total, value) => total + value, 0) / values.length).toFixed(2) : '—';
    };
    return [sum('quantityLiters').toFixed(2), average('fat'), average('snf'), average('clr'), average('rate'),
      sum('grossAmount').toFixed(2), sum('reduction').toFixed(2), sum('bonus').toFixed(2), ''];
  };
  const morningTotal = aggregate('MORNING');
  const eveningTotal = aggregate('EVENING');
  const totalRow = [...morningTotal, ...eveningTotal].map((value) => `<td>${text(value)}</td>`).join('');
  const pageSize = settlementStatementPageSize(model);
  const pageWidthMm = pageSize.width / 1000;
  const pageHeightMm = pageSize.height / 1000;
  return `<!doctype html><html lang="mr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${text(model.customerName)} · ${text(model.billNumber)}</title><style>
@page{size:${pageWidthMm}mm ${pageHeightMm}mm;margin:5mm}*{box-sizing:border-box}html,body{margin:0;padding:0;font-family:"Nirmala UI","Noto Sans Devanagari",Mangal,Arial,sans-serif;color:#111}
body{font-size:6pt;line-height:1.18}.statement{width:100%;break-inside:avoid}.receipt-title{text-align:center;background:#e6e6e6;font-size:10pt;font-weight:700;padding:1.5mm}.brand{text-align:center;margin:1.5mm 0}.brand h1{margin:0;font-size:12pt}.brand p{margin:1mm}.customer{display:flex;justify-content:space-between;align-items:center;font-size:8pt;margin:2mm 0}.period{text-align:center;font-weight:600;margin:1mm 0 2mm}
table{width:100%;border-collapse:collapse;table-layout:fixed;font-size:5.2pt}thead{display:table-header-group}tr{break-inside:avoid}th,td{border:1px solid #222;padding:.85mm .45mm;text-align:center;vertical-align:middle;overflow-wrap:anywhere}th{background:#ededed;font-weight:700}.numeric{font-variant-numeric:tabular-nums}.total td{font-weight:700;background:#f4f4f4}.summary{display:grid;grid-template-columns:1fr 1fr 1fr 1fr 1.35fr;gap:0;margin-top:1.5mm}.summary div{border:1px solid #333;padding:1mm 1.5mm;display:flex;justify-content:space-between}.grand{font-weight:800;font-size:9pt;background:#e9e9e9}.footer{text-align:center;margin-top:2mm;font-size:5.5pt}
@media screen{body{padding:6mm;background:#eceff3}.statement{background:#fff;padding:6mm;box-shadow:0 2px 12px #0002;width:${pageWidthMm - 12}mm} }
</style></head><body><main class="statement"><div class="receipt-title">दूध संकलन पावती</div><header class="brand"><h1>${text(model.dairyName)}</h1><p>डेअरी कोड: ${text(model.dairyCode)} · पावती क्र.: ${text(model.billNumber)}</p></header>
<div class="period">कालावधी: ${text(model.startsOn)} ते ${text(model.endsOn)} · तयार दिनांक: ${text(model.generatedAt)}</div><section class="customer"><strong>ग्राहक: ${text(model.customerName)} (${text(model.customerCode)})</strong><span>${text(model.customerMobile)} ${text(model.customerAddress)}</span></section>
<table><thead><tr><th rowspan="2">दिनांक</th><th rowspan="2">उत्पादन</th><th colspan="9">सकाळ</th><th colspan="9">सायंकाळ</th></tr><tr>${Array.from({length:2},()=>['प्रमाण (लि.)','फॅट','SNF','CLR','दर (₹)','एकूण (₹)','कपात (₹)','बोनस (₹)','नोंद'].map((label)=>`<th>${label}</th>`).join('')).join('')}</tr></thead><tbody>${rows || '<tr><td colspan="20">या कालावधीत दूध संकलन नाही</td></tr>'}<tr class="total"><td colspan="2">एकूण / सरासरी</td>${totalRow}</tr></tbody></table>
<section class="summary"><div><span>एकूण प्रमाण</span><strong>${text(model.totalLiters)} L</strong></div><div><span>एकूण रक्कम</span><strong>₹ ${text(model.grossAmount)}</strong></div><div><span>कपात</span><strong>₹ ${text(model.reductions)}</strong></div><div><span>बोनस</span><strong>₹ ${text(model.bonus)}</strong></div><div class="grand"><span>कालावधीची निव्वळ रक्कम</span><strong>₹ ${text(model.netPayable)}</strong></div></section>
<section class="summary"><div><span>मागील बाकी</span><strong>₹ ${text(model.previousBalance)}</strong></div><div><span>भरलेली रक्कम</span><strong>₹ ${text(model.paymentsReceived)}</strong></div><div><span>इतर समायोजन</span><strong>₹ ${text(model.otherAdjustment)}</strong></div><div class="grand" style="grid-column:span 2"><span>एकूण देय बाकी</span><strong>₹ ${text(model.balanceDue)}</strong></div></section><footer class="footer">${text(model.footerMessage)} · ${text(model.dairyName)} · ${text(model.dairyCode)}</footer></main></body></html>`;
}

export function renderLoanStatusHtml(model: LoanStatusPdfModel): string {
  const t = (value: string | null) => escapeHtml(value ?? '—');
  const kinds: Record<string, string> = {
    'Loan principal recorded': 'कपात खात्याची मूळ रक्कम नोंदवली', 'Manual payment': 'हस्तचलित परतफेड',
    'Milk collection recovery': 'दूध संकलनातून कपात', 'Balance adjustment': 'शिल्लक समायोजन',
    'Loan cancelled': 'कपात खाते रद्द केले', 'Ledger reversal': 'नोंद उलटवली',
  };
  const statuses: Record<string, string> = { ACTIVE: 'सक्रिय', PAUSED: 'थांबवले', COMPLETED: 'पूर्ण', CANCELLED: 'रद्द' };
  const rows = model.entries.map((entry) => `<tr><td>${t(entry.date)}</td><td>${t(kinds[entry.kind] ?? entry.kind)}</td><td class="amount">₹ ${t(entry.amount)}</td><td>${t(entry.note)}</td></tr>`).join('');
  return `<!doctype html><html lang="mr"><head><meta charset="utf-8"><title>कपात खाते ${t(model.loanCode)}</title><style>
@page{size:A4 portrait;margin:14mm}*{box-sizing:border-box}html,body{font-family:"Nirmala UI","Noto Sans Devanagari",Mangal,Arial,sans-serif}body{font-size:10pt;color:#182338}.header{border-bottom:2px solid #334155;padding-bottom:5mm}.header h1{margin:0;font-size:18pt}.muted{color:#64748b}.summary{display:grid;grid-template-columns:1fr 1fr;gap:3mm;margin:6mm 0}.item{padding:4mm;border:1px solid #dce2eb;border-radius:2mm}.item span{display:block;color:#64748b;font-size:8pt}.item strong{display:block;margin-top:1mm;font-size:11pt}table{width:100%;border-collapse:collapse}th,td{border-bottom:1px solid #dce2eb;padding:2.5mm;text-align:left}th{background:#f0f3f7}.amount{text-align:right}.foot{margin-top:8mm;color:#64748b;text-align:center;font-size:8pt}
</style></head><body><header class="header"><h1>${t(model.dairyName)}</h1><div class="muted">डेअरी कोड ${t(model.dairyCode)} · कपात कोड ${t(model.loanCode)}</div><p>ग्राहक ${t(model.customerCode)} · ${t(model.customerName)} ${model.mobile ? `· ${t(model.mobile)}` : ''}</p></header>
<section class="summary"><div class="item"><span>मूळ रक्कम</span><strong>₹ ${t(model.principalAmount)}</strong></div><div class="item"><span>सध्याची बाकी</span><strong>₹ ${t(model.outstanding)}</strong></div><div class="item"><span>प्रति संकलन कपात</span><strong>₹ ${t(model.reductionPerCollection)}</strong></div><div class="item"><span>अंदाजित समाप्ती दिनांक</span><strong>${t(model.estimatedEndOn)}</strong></div><div class="item"><span>सुरुवातीचा दिनांक</span><strong>${t(model.startedOn)}</strong></div><div class="item"><span>सध्याची स्थिती</span><strong>${t(statuses[model.status] ?? model.status)}</strong></div></section>
<h2>खातेवही</h2><table><thead><tr><th>दिनांक</th><th>नोंद</th><th class="amount">रक्कम</th><th>तपशील</th></tr></thead><tbody>${rows || '<tr><td colspan="4">खातेवहीत नोंदी नाहीत</td></tr>'}</tbody></table><p class="foot">तयार केले ${t(model.generatedAt)} · DairyFlow</p></body></html>`;
}

export function renderCollectionReportHtml(model: CollectionReportPdfModel): string {
  const t = (value: string | null) => escapeHtml(value ?? '—');
  const period = ({ 'Daily report': 'दैनिक अहवाल', 'Weekly report': 'साप्ताहिक अहवाल', 'Monthly report': 'मासिक अहवाल' } as Record<string, string>)[model.periodLabel] ?? 'संकलन अहवाल';
  const shift = (value: string) => ({ Morning: 'सकाळ', Evening: 'संध्याकाळ' } as Record<string, string>)[value] ?? value;
  const milk = (value: string) => ({ COW: 'गायीचे दूध', BUFFALO: 'म्हशीचे दूध', Cow: 'गायीचे दूध', Buffalo: 'म्हशीचे दूध' } as Record<string, string>)[value] ?? value;
  const rows = model.rows.map((row) => `<tr>
    <td>${t(row.receiptNumber)}</td><td>${t(row.date)}<small>${t(row.time)}</small></td>
    <td>${t(row.customerCode)}<small>${t(row.customerName)}</small></td><td>${t(shift(row.shift))}</td>
    <td>${t(milk(row.milkType))}</td><td class="n">${t(row.quantityLiters)}</td>
    <td class="n">${t(row.fat)}</td><td class="n">${t(row.snf)}</td><td class="n">${t(row.clr)}</td>
    <td class="n">₹${t(row.rate)}</td><td class="n">₹${t(row.grossAmount)}</td>
    <td class="n">₹${t(row.bonus)}</td><td class="n">₹${t(row.reduction)}</td><td class="n">₹${t(row.netAmount)}</td>
  </tr>`).join('');
  return `<!doctype html><html lang="mr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${period} · ${t(model.dairyName)}</title><style>
@page{size:A4 landscape;margin:9mm}*{box-sizing:border-box}html,body{margin:0;padding:0;font-family:"Nirmala UI","Noto Sans Devanagari",Mangal,Arial,sans-serif;color:#182338}
body{font-size:7.3pt;line-height:1.3}.head{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:2px solid #334155;padding-bottom:4mm;margin-bottom:4mm}.head h1{font-size:14pt;margin:0}.head p{margin:1mm 0;color:#64748b}.period{text-align:right}.period strong{display:block;font-size:10pt}
table{width:100%;border-collapse:collapse;table-layout:fixed;font-size:6.5pt}thead{display:table-header-group}tr{break-inside:avoid}th{background:#edf1f7;color:#43516a;text-align:left;font-size:6pt}th,td{border:1px solid #d6dce6;padding:1.4mm .8mm;vertical-align:top;overflow-wrap:anywhere}.n{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}small{display:block;color:#68768c;font-size:5.6pt;margin-top:.5mm}.total{font-weight:700;background:#f4f6f9}.summary{display:flex;justify-content:flex-end;gap:8mm;margin-top:4mm;padding-top:2mm;border-top:1px solid #cbd5e1}.summary strong{margin-left:2mm}.foot{margin-top:3mm;color:#8792a3;text-align:right;font-size:6pt}
@media screen{body{padding:9mm;background:#eef1f5}.sheet{background:#fff;padding:9mm;box-shadow:0 2px 12px #0f172a15}}
</style></head><body><main class="sheet"><header class="head"><div><h1>${t(model.dairyName)}</h1><p>डेअरी कोड ${t(model.dairyCode)}</p><p>दूध संकलन अहवाल · ${period}</p></div><div class="period"><strong>${t(model.startsOn)} – ${t(model.endsOn)}</strong>तयार दिनांक ${t(model.generatedAt)}<br>${model.rows.length} संकलन नोंदी</div></header>
<table><thead><tr><th>पावती</th><th>दिनांक / वेळ</th><th>ग्राहक</th><th>पाळी</th><th>दूध</th><th class="n">प्रमाण (लि.)</th><th class="n">फॅट</th><th class="n">SNF</th><th class="n">CLR</th><th class="n">दर/लि.</th><th class="n">एकूण</th><th class="n">बोनस</th><th class="n">कपात</th><th class="n">निव्वळ देय</th></tr></thead><tbody>${rows || '<tr><td colspan="14">संकलन नोंदी नाहीत</td></tr>'}<tr class="total"><td colspan="5">एकूण · ${model.rows.length} नोंदी</td><td class="n">${t(model.totalLiters)}</td><td colspan="4"></td><td class="n">₹${t(model.grossAmount)}</td><td class="n">₹${t(model.bonus)}</td><td class="n">₹${t(model.reduction)}</td><td class="n">₹${t(model.netAmount)}</td></tr></tbody></table>
<div class="summary"><span>एकूण लिटर<strong>${t(model.totalLiters)} लि.</strong></span><span>एकूण<strong>₹${t(model.grossAmount)}</strong></span><span>बोनस<strong>₹${t(model.bonus)}</strong></span><span>कपात<strong>₹${t(model.reduction)}</strong></span><span>निव्वळ देय<strong>₹${t(model.netAmount)}</strong></span></div><div class="foot">DairyFlow · ${t(model.dairyCode)}</div></main></body></html>`;
}
