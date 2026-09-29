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

export interface SettlementStatementLine {
  date: string;
  shift: string;
  milkType: string;
  quantityLiters: string;
  fat: string;
  snf: string | null;
  rate: string;
  grossAmount: string;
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

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => {
    switch (character) {
      case '&': return '&amp;';
      case '<': return '&lt;';
      case '>': return '&gt;';
      case '"': return '&quot;';
      default: return '&#39;';
    }
  });
}

export function renderDailyReceiptHtml(model: DailyReceiptModel): string {
  const text = (value: string | null) => escapeHtml(value ?? '—');
  const line = (label: string, value: string | null) =>
    `<div class="line"><span>${escapeHtml(label)}</span><strong>${text(value)}</strong></div>`;

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Milk receipt ${text(model.receiptNumber)}</title>
<style>
@page{size:2in 2in;margin:0.045in}
*{box-sizing:border-box}html,body{margin:0;padding:0;width:100%;font-family:Arial,sans-serif;color:#111}
.receipt{width:100%;font-size:6.2pt;line-height:1.14}.title{text-align:center;font-size:8pt;font-weight:700;overflow-wrap:anywhere}
.sub{text-align:center;font-size:5.4pt;margin:1px 0 3px;overflow-wrap:anywhere}.rule{border-top:1px dashed #333;margin:2px 0}
.line{display:flex;justify-content:space-between;gap:3px;white-space:normal}.line span{overflow:hidden;text-overflow:ellipsis}.line strong{font-weight:600;text-align:right;max-width:68%;overflow-wrap:anywhere}
.net{font-size:7pt;font-weight:700}.footer{text-align:center;font-size:5pt;margin-top:3px;overflow-wrap:anywhere}
@media screen{body{width:2in;min-height:2in;background:#fff;padding:.045in}.receipt{outline:1px solid #d1d5db;min-height:1.9in}}
</style></head><body><main class="receipt">
<div class="title">${text(model.dairyName)}</div><div class="sub">Code ${text(model.dairyCode)}</div><div class="rule"></div>
${line('Date / Time', `${model.date} ${model.time}`)}${line('Receipt', model.receiptNumber)}
${line('Customer', `${model.customerCode} ${model.customerName}`)}${line('Shift / Milk', `${model.shift} / ${model.milkType}`)}
<div class="rule"></div>${line('Qty (L)', model.quantityLiters)}${line('FAT / SNF / CLR', `${model.fat} / ${model.snf ?? '—'} / ${model.clr ?? '—'}`)}
${line('Rate', model.rate)}${line('Gross', model.grossAmount)}${line('Reduction', model.reduction)}
${line('Loan recovery', model.loanRecovery)}${line('Bonus', model.bonus)}
<div class="rule"></div><div class="line net"><span>Net amount</span><strong>${text(model.netAmount)}</strong></div>
<div class="footer">${text(model.footerMessage)}</div></main></body></html>`;
}

export function renderSettlementStatementHtml(model: SettlementStatementModel): string {
  const text = (value: string | null) => escapeHtml(value ?? '—');
  const summaryLine = (label: string, value: string | null) =>
    `<div class="summary-line"><span>${escapeHtml(label)}</span><strong>${text(value)}</strong></div>`;
  const rows = model.lines.map((line) => `<tr>
    <td>${text(line.date)}<small>${text(line.shift)} · ${text(line.milkType)}</small></td>
    <td class="numeric">${text(line.quantityLiters)} L</td>
    <td class="numeric">${text(line.fat)} / ${text(line.snf)}</td>
    <td class="numeric">₹${text(line.rate)}</td>
    <td class="numeric">₹${text(line.grossAmount)}</td>
    <td class="numeric">₹${text(line.netAmount)}</td>
  </tr>`).join('');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Settlement ${text(model.billNumber)}</title><style>
@page{size:A5 portrait;margin:12mm}*{box-sizing:border-box}html,body{margin:0;padding:0;font-family:Arial,sans-serif;color:#1e293b}
body{font-size:9pt;line-height:1.35}.statement{width:100%;max-width:124mm;margin:0 auto}.header{display:flex;justify-content:space-between;gap:8mm;padding-bottom:5mm;border-bottom:2px solid #334155}
.brand h1{margin:0;font-size:16pt}.brand p,.period{margin:2mm 0 0;color:#64748b}.period{text-align:right}.customer{margin:6mm 0;padding:4mm;background:#f5f7fa;border-radius:2mm}.customer strong{display:block;font-size:12pt;margin-bottom:1mm}
table{width:100%;border-collapse:collapse;font-size:7.5pt}thead{display:table-header-group}th{background:#f1f4f8;color:#526174;text-align:left;font-size:7pt}th,td{padding:2.1mm 1.5mm;border-bottom:1px solid #e2e8f0;vertical-align:top}.numeric{text-align:right;white-space:nowrap}small{display:block;color:#64748b;font-size:6.5pt}
.totals{display:grid;grid-template-columns:1fr 58mm;gap:8mm;margin-top:6mm}.summary{border-top:1px solid #cbd5e1;padding-top:2mm}.summary-line{display:flex;justify-content:space-between;gap:4mm;padding:1.1mm 0}.summary-line strong{text-align:right}.balance{margin-top:2mm;padding:3mm;background:#eef4ff;border-radius:2mm;font-size:11pt}.balance strong{color:#284ac8}.footer{margin-top:12mm;padding-top:3mm;border-top:1px solid #cbd5e1;color:#64748b;text-align:center;font-size:8pt}
@media screen{body{background:#eef1f5;padding:12mm}.statement{background:#fff;padding:12mm;min-height:186mm;box-shadow:0 2px 12px #0f172a15}}
</style></head><body><main class="statement"><header class="header"><div class="brand"><h1>${text(model.dairyName)}</h1><p>Dairy code ${text(model.dairyCode)}</p></div><div class="period"><strong>10-Day Settlement</strong><br>${text(model.startsOn)} to ${text(model.endsOn)}<br>Bill ${text(model.billNumber)}</div></header>
<section class="customer"><strong>${text(model.customerName)}</strong><div>${text(model.customerCode)}${model.customerMobile ? ` · ${text(model.customerMobile)}` : ''}</div><div>${text(model.customerAddress)}</div></section>
<table><thead><tr><th>Date / shift</th><th class="numeric">Quantity</th><th class="numeric">FAT / SNF</th><th class="numeric">Rate</th><th class="numeric">Gross</th><th class="numeric">Net</th></tr></thead><tbody>${rows || '<tr><td colspan="6">No collection rows</td></tr>'}</tbody></table>
<section class="totals"><div>${summaryLine('Total litres', `${model.totalLiters} L`)}${summaryLine('Gross amount', `₹${model.grossAmount}`)}${summaryLine('Bonus', `₹${model.bonus}`)}${summaryLine('Reductions', `₹${model.reductions}`)}${summaryLine('Loan recovery', `₹${model.loanRecovery}`)}${summaryLine('Other adjustment', `₹${model.otherAdjustment}`)}${summaryLine('Period payable', `₹${model.netPayable}`)}${summaryLine('Previous balance', `₹${model.previousBalance}`)}${summaryLine('Payments received', `₹${model.paymentsReceived}`)}<div class="summary-line balance"><span>Balance due</span><strong>₹${text(model.balanceDue)}</strong></div></div><div></div></section>
<footer class="footer">${text(model.footerMessage)}<br>${text(model.dairyName)} · ${text(model.dairyCode)}</footer></main></body></html>`;
}
