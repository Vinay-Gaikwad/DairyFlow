const { app, BrowserWindow } = require('electron');
app.on('window-all-closed', () => {});
const fs = require('node:fs');
const path = require('node:path');
const ts = require('../node_modules/typescript');
const source = fs.readFileSync(path.join(__dirname, '../packages/printing/src/index.ts'), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const moduleExports = {};
new Function('exports', compiled)(moduleExports);
const longName = 'श्री गणपत विठ्ठल पाटील आणि कुटुंब दूध उत्पादक '.repeat(4);
const amount = '123456789012.99';
const collection = { dairyName:'Dairy', dairyCode:'1', date:'26/12/2026', time:'12:00', receiptNumber:'C-123', customerCode:'123', customerName:longName, shift:'Morning', milkType:'Cow', quantityLiters:'12345', fat:'4.2', snf:'8.5', clr:'25', rate:amount, grossAmount:amount, reduction:amount, loanRecovery:amount, bonus:amount, netAmount:amount, footerMessage:'धन्यवाद पुन्हा या '.repeat(10) };
const sale = { dairyName:'Dairy', dairyCode:'1', receiptNumber:'S-123', date:'26/12/2026', time:'12:00', milkType:'BUFFALO', quantityLiters:'12345', rate:amount, totalAmount:amount, note:longName + ' नोंद '.repeat(25) };
const report = { dairyName:'Dairy', dairyCode:'1', periodLabel:'DAILY', startsOn:'26/12/2026', endsOn:'26/12/2026', generatedAt:'26/12/2026', rows:[], totalLiters:'0', grossAmount:'0', bonus:'0', reduction:'0', netAmount:'0' };
app.whenReady().then(async () => {
  const docs = [
    ['shared-collection', moduleExports.renderDailyReceiptHtml(collection)],
    ['shared-sale', moduleExports.renderMilkSaleReceiptHtml(sale)],
    ['legacy-collection', fs.readFileSync(path.join(__dirname,'legacy-collection.html'),'utf8')],
    ['legacy-sale', fs.readFileSync(path.join(__dirname,'legacy-sale.html'),'utf8')],
    ['report-a4', moduleExports.renderCollectionReportHtml(report)],
  ];
  for (const [name, html] of docs) {
    const win = new BrowserWindow({show:false, webPreferences:{sandbox:true}});
    await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
    await win.webContents.executeJavaScript('document.fonts.ready');
    const pdf = await win.webContents.printToPDF({pageSize:name === 'report-a4' ? 'A4' : {width:75/25.4,height:90/25.4}, preferCSSPageSize:true, printBackground:true, margins:{top:0,bottom:0,left:0,right:0}});
    fs.writeFileSync(path.join(__dirname, name+'.pdf'), pdf);
    win.destroy();
  }
  app.quit();
}).catch(error => { console.error(error); app.exit(1); });
