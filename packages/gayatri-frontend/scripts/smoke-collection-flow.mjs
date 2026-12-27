import { readFile, writeFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const temp = await mkdtemp(join(tmpdir(), 'gayatri-collection-'));
try {
  const template = await readFile(new URL('../src/gayatri.html', import.meta.url), 'utf8');
  const source = await readFile(new URL('../src/gayatri.js', import.meta.url), 'utf8');
  const smoke = `
    const result = document.createElement('pre');
    result.id = 'smoke-result';
    document.body.appendChild(result);
    window.addEventListener('error', (event) => { result.textContent = 'SMOKE_RESULT:FAIL ' + event.message; });
    if (location.search.includes('print-sample')) {
      document.getElementById('billing-month').value = '2026-12';
      document.getElementById('billing-period-select').value = '3';
      farmers = Array.from({ length: 3 }, (_, index) => ({ code: index + 1, name: 'नमुना उत्पादक ' + (index + 1), milkType: 'गाय', phone: '' }));
      collections = farmers.flatMap((farmer) => Array.from({ length: 6 }, (_, index) => ({
        id: farmer.code + '-' + index, farmerCode: farmer.code, date: String(21 + Math.floor(index / 2)).padStart(2, '0') + '/12/2026',
        shift: index % 2 ? 'सायंकाळ' : 'सकाळ', milkType: 'गाय', liters: 5 + index, fat: 4.2, snf: 8.5,
        rate: 40, gross: (5 + index) * 40, savingsDed: 2, loanDed: 0,
      })));
      const sample = buildRollBillingDocument();
      if (!sample) throw new Error('Sample bill was empty');
      result.dataset.printSample = btoa(unescape(encodeURIComponent(sample.html)));
      window.gayatriPrint = { printHtml: async (html) => {
        const key = result.dataset.receiptSample ? 'saleSample' : 'receiptSample';
        result.dataset[key] = btoa(unescape(encodeURIComponent(html)));
        return true;
      } };
      const longName = 'श्री गणपत विठ्ठल पाटील आणि कुटुंब दूध उत्पादक '.repeat(3);
      triggerReceiptPrint({ date: '26/12/2026', time: '12:40', farmerCode: 1, farmerName: longName,
        milkType: 'गाय', liters: 12345, fat: 4.2, snf: 8.5, rate: 40, gross: 123456789, savingsDed: 2, loanDed: 0, net: 123456787 }, farmers[0]);
      setTimeout(() => triggerSaleReceiptPrint({ date: '26/12/2026', time: '12:45', saleCategory: 'रजिस्टर ग्राहक',
        buyerName: longName, milkType: 'गाय', liters: 2345, rate: 50, total: 123456789, previousBalance: 987654321 }), 350);
      result.textContent = 'SMOKE_RESULT:PASS';
    } else {
    const check = (ok, message) => { if (!ok) throw new Error(message); };
    const chartCheck = makeRateChart({ minFat: 40, maxFat: 42 }, (fatValue) => ({ snf: fatValue, rate: fatValue * 11 }));
    check(chartCheck.rows.length === 3, 'FAT chart did not generate one row per FAT step');
    check(makeRateChart({ minFat: 0, maxFat: 200 }).rows.length === 201, 'Full allowed FAT range was artificially limited');
    check(rateFromChart(chartCheck, 3.9, 3.9) === 44, 'Below-minimum FAT did not clamp to the first rate');
    check(Math.abs(rateFromChart(chartCheck, 4.1, 4.1) - 45.1) < 0.000001, 'FAT/SNF pair did not select its matching row');
    check(rateFromChart(chartCheck, 9, 9) === 46.2, 'Above-maximum FAT did not clamp to the last rate');
    const pairLookup = makeRateChart({ minFat: 40, maxFat: 41 }, (fatValue) => Math.round(fatValue * 10) === 40
      ? { snf: 4.2, rate: 12 }
      : { snf: 4.0, rate: 13 });
    check(rateFromChart(pairLookup, 4.1, 4.2) === 12, 'SNF was not used when selecting the nearest configured pair');
    const code = document.getElementById('form-farmer-code');
    const liters = document.getElementById('form-liters');
    const fat = document.getElementById('form-fat');
    const form = document.getElementById('milk-collection-form');
    const dialog = document.getElementById('collection-delete-dialog');
    window.confirm = () => { throw new Error('Native confirmation was called'); };
    window.print = () => {};
    farmers = [{ code: 101, name: 'Test Farmer', milkType: 'म्हैस', loanBalance: 100, loanRecoveryPerCollection: 10, savingsBalance: 0 }];
    document.getElementById('form-snf').value = '9';
    const fill = (element, value) => { element.value = value; element.dispatchEvent(new Event('input', { bubbles: true })); };
    const submit = () => form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    try {
      window.renderAllDairyData();
      const collectionDate = document.getElementById('collection-date');
      check(collectionDate.type === 'date' && collectionDate.value === localDateIso(new Date()), 'Collection date did not default to today');
      const billingDate = localDateIso(new Date());
      document.getElementById('billing-month').value = billingDate.slice(0, 7);
      document.getElementById('billing-period-select').value = String(Math.min(3, Math.ceil(Number(billingDate.slice(8, 10)) / 10)));
      document.getElementById('bonus-rate-input').value = '2';
      fill(code, '101'); fill(liters, '2'); fill(fat, '6.5'); document.getElementById('form-savings-ded').focus(); fill(document.getElementById('form-savings-ded'), '12'); submit();
      check(collections.length === 1, 'First collection was not saved');
      check(farmers[0].loanBalance === 90 && loans.length === 1, 'First loan recovery was not recorded');
      check(farmers[0].savingsBalance === 12, 'First savings deduction was not recorded: ' + farmers[0].savingsBalance + ' / ' + collections[0].savingsDed);
      check(bonusSummaryCache[0].liters === 2 && bonusSummaryCache[0].bonus === 4, 'Bonus did not update after collection');
      check(document.getElementById('billing-tbody').textContent.includes('2.0 L'), '10-day bill did not update after collection');
      const individualSavingsCodeInput = document.getElementById('indiv-savings-farmer-code');
      const individualSavingsSelect = document.getElementById('indiv-savings-farmer-select');
      individualSavingsSelect.innerHTML = '<option value="">-- उत्पादक निवडा --</option>';
      const wasAdmin = window.gayatriIsAdmin;
      window.gayatriIsAdmin = true;
      switchSavingsSubTab('individual-savings');
      window.gayatriIsAdmin = wasAdmin;
      check(Array.from(individualSavingsSelect.options).some((option) => option.value === '101'), 'Opening Individual Savings did not load the farmer list');
      individualSavingsSelect.innerHTML = '<option value="">-- उत्पादक निवडा --</option>';
      individualSavingsCodeInput.value = '101';
      check(selectIndividualSavingsFarmerByCode(), 'Individual savings could not find farmer when the dropdown was empty');
      check(individualSavingsSelect.value === '101' && individualSavingsCodeInput.value === '101', 'Code lookup did not select and sync the farmer');
      check(document.getElementById('indiv-savings-selected-farmer').textContent.includes('101 - Test Farmer'), 'Selected farmer was not identified');
      check(document.getElementById('indiv-savings-total-bal').textContent.includes('12.00') && document.getElementById('indiv-savings-entries-count').textContent === '1', 'Selected farmer savings did not use collection data');
      const savingsCollections = collections;
      collections = savingsCollections.map((entry) => ({ ...entry, farmerCode: '101', savingsDed: 0 }));
      renderIndividualSavingsDetails();
      check(document.getElementById('indiv-savings-entries-count').textContent === '1' && document.getElementById('indiv-savings-history-tbody').textContent.includes('बचत कपातीच्या नोंदी नाहीत'), 'Farmer with milk entries and no savings did not show a clear result');
      collections = savingsCollections;
      individualSavingsSelect.value = '';
      handleIndividualSavingsFarmerSelection();
      check(individualSavingsCodeInput.value === '', 'Dropdown selection did not sync the farmer code field');
      const selectedPeriod = document.getElementById('billing-period-select');
      const originalPeriod = selectedPeriod.value;
      selectedPeriod.value = originalPeriod === '1' ? '2' : '1';
      generateBillingData();
      check(document.getElementById('billing-tbody').textContent.includes('0.0 L'), '10-day bill included milk from another period');
      selectedPeriod.value = originalPeriod;
      generateBillingData();
      const firstRollHtml = buildRollBillingDocument().html;
      check(firstRollHtml.includes('@page{size:A4 portrait;margin:5mm}'), '10-day bill did not target A4');
      check(!firstRollHtml.includes('style="page:roll') && !firstRollHtml.includes('page-break-after:always'), '10-day bill still forces gaps between bills');
      const firstRollDoc = new DOMParser().parseFromString(firstRollHtml, 'text/html');
      check(firstRollDoc.querySelectorAll('.roll-bill').length === 1, 'Roll PDF included a farmer without a bill');
      const originalCollections = collections;
      collections = Array.from({ length: 12 }, (_, index) => ({ ...originalCollections[0], id: 'sample-' + index, liters: index + 1 }));
      const longRollDoc = new DOMParser().parseFromString(buildRollBillingDocument().html, 'text/html');
      check(longRollDoc.querySelectorAll('.roll-bill tbody tr').length === 12, 'Roll bill omitted collection rows');
      collections = originalCollections;
      check(document.getElementById('summary-grand-liters').textContent.includes('2.0 L'), 'Daily summary did not update after collection');
      check(String(loans[0].collectionId) === String(collections[0].id), 'Loan recovery is not linked to the entry');
      renderRecentCollections();
      const deleteButton = document.querySelector('#recent-collection-tbody button[title*=Delete]');
      check(deleteButton, 'Delete button missing');
      deleteButton.click();
      check(!dialog.classList.contains('hidden'), 'Delete dialog did not open');
      document.querySelector('#collection-delete-dialog button[data-onclick*=cancel]').click();
      check(dialog.classList.contains('hidden') && collections.length === 1, 'Cancel did not preserve the entry');
      deleteButton.click();
      document.getElementById('confirm-collection-delete').click();
      check(dialog.classList.contains('hidden'), 'Delete dialog remained over inputs');
      check(collections.length === 0, 'Collection was not deleted');
      check(farmers[0].loanBalance === 100 && loans.length === 0, 'Deleted loan recovery was not reversed');
      check(farmers[0].savingsBalance === 0, 'Deleted savings deduction was not reversed');
      check(bonusSummaryCache[0].liters === 0 && bonusSummaryCache[0].bonus === 0, 'Deleted collection remained in bonus');
      check(document.getElementById('billing-tbody').textContent.includes('0.0 L'), 'Deleted collection remained in 10-day bill');
      check(JSON.parse(localStorage.getItem('gayatri_collections_data')).length === 0, 'Deleted collection remained in stored records');
      check(document.getElementById('summary-grand-liters').textContent.includes('0.0 L'), 'Deleted collection remained in daily summary');
      check(!code.disabled && !liters.disabled && !fat.disabled, 'An entry field was disabled');
      setTimeout(() => {
        try {
          check(document.activeElement !== code, 'Deletion forced focus back to the entry field');
          code.focus();
          check(document.activeElement === code, 'Farmer code field cannot receive focus');
          fill(code, '101'); fill(liters, '3'); fill(fat, '6.5'); submit();
          check(collections.length === 1, 'New collection could not be saved after deletion');
          check(collections[0].liters === 3, 'New collection has the wrong quantity');
          check(farmers[0].loanBalance === 90 && loans.length === 1, 'Replacement loan recovery is incorrect');
          check(JSON.parse(localStorage.getItem('gayatri_collections_data')).length === 1, 'New collection was not persisted');
          editCollection(collections[0].id);
          document.getElementById('form-savings-ded').focus(); fill(document.getElementById('form-savings-ded'), '7');
          fill(document.getElementById('form-loan-ded'), '5');
          submit();
          check(collections.length === 1 && collections[0].savingsDed === 7 && collections[0].loanDed === 5, 'Edited collection deductions were not saved');
          check(farmers[0].savingsBalance === 7 && farmers[0].loanBalance === 95, 'Edited collection did not reconcile farmer balances');
          check(loans.length === 1 && loans[0].amount === 5 && String(loans[0].collectionId) === String(collections[0].id), 'Edited collection did not replace its loan recovery');
          check(document.getElementById('billing-tbody').textContent.includes('₹7.00'), 'Edited savings did not update 10-day bill');
          saleCustomers = [{ code: 501, name: 'Test Customer', milkType: 'म्हैस', totalPurchased: 0, paidBill: 0, balanceBill: 0 }];
          populateSaleCustomerDropdowns();
          const saleSelect = document.getElementById('reg-sale-farmer-select');
          const saleLiters = document.getElementById('reg-sale-liters');
          const saleRate = document.getElementById('reg-sale-rate');
          saleSelect.value = '501';
          fill(saleLiters, '2'); fill(saleRate, '75');
          saveRegisterCustomerSale('Cash');
          check(sales.length === 1, 'First retail sale was not saved');
          document.querySelector('#sales-log-tbody button[data-onclick^="deleteSaleRecord"]').click();
          const saleDialog = document.getElementById('record-delete-dialog');
          check(!saleDialog.classList.contains('hidden'), 'Retail sale delete dialog did not open');
          document.getElementById('cancel-record-delete').click();
          check(saleDialog.classList.contains('hidden') && sales.length === 1, 'Cancel deleted the retail sale');
          document.querySelector('#sales-log-tbody button[data-onclick^="deleteSaleRecord"]').click();
          document.getElementById('confirm-record-delete').click();
          check(saleDialog.classList.contains('hidden') && sales.length === 0, 'Retail sale dialog remained open or sale was not deleted');
          saleLiters.focus();
          check(document.activeElement === saleLiters, 'Retail sale liters field cannot receive focus after deletion');
          fill(saleLiters, '3'); fill(saleRate, '75');
          saveRegisterCustomerSale('Cash');
          check(sales.length === 1 && sales[0].liters === 3, 'New retail sale could not be saved after deletion');
          window.gayatriIsAdmin = true;
          switchAdminSubTab('ratemaster');
          check(rateChartDrafts.cow && rateChartDrafts.buff, 'Opening the rate master did not initialize both rate charts');
          check(!document.getElementById('cow-min-snf') && !document.getElementById('buff-max-snf'), 'Starting or ending SNF range inputs are still present');
          document.getElementById('cow-min-fat').value = '4.0';
          document.getElementById('cow-max-fat').value = '4.1';
          generateRateTable('cow');
          check(rateChartDrafts.cow.rows.length === 2, 'Generated FAT rows did not follow the chosen FAT limits');
          check(rateChartDrafts.cow.rows.every((row) => row.snf === '' && row.rate === ''), 'Generated SNF and rate cells were not left for manual entry');
          updateRateTableValue('cow', 0, 'snf', '8.5');
          updateRateTableValue('cow', 0, 'rate', '30');
          check(rateChartDrafts.cow.rows[0].snf === '8.5' && rateChartDrafts.cow.rows[0].rate === '30', 'Manual SNF and rate entry did not update the chart');
          const smallRange = { minFat: 40, maxFat: 41 };
          rateChartDrafts = {
            cow: makeRateChart(smallRange, () => ({ snf: 8.5, rate: 30 })),
            buff: makeRateChart(smallRange, (fatValue) => Math.round(fatValue * 10) === 41
              ? { snf: 4.2, rate: 45.2 }
              : { snf: 4.0, rate: 45.0 }),
          };
          setRateChartInputs('cow', rateChartDrafts.cow);
          setRateChartInputs('buff', rateChartDrafts.buff);
          document.getElementById('rate-entry-date').value = localDateIso(new Date());
          document.getElementById('rate-effective-date').value = '2000-01-01';
          saveRateMasterSettings();
          check(Math.abs(collections[0].rate - 45.2) < 0.000001 && Math.abs(collections[0].gross - 135.6) < 0.000001, 'Backdated chart did not recalculate saved collections');
          check(saleRatesConfig.cow === 55 && saleRatesConfig.buff === 75, 'Purchase chart save changed selling rates');
          window.gayatriCurrentFinancialYear = { start_date: '2025-04-01', end_date: '2026-03-31' };
          currentShift = 'सकाळ';
          collections = [{ id: 'historical-collection', date: '02/01/2026', shift: 'सकाळ', milkType: 'गाय', liters: 7 }];
          sales = [{ id: 'historical-retail-sale', date: '02/01/2026', shift: 'सकाळ', milkType: 'गाय', liters: 2 }];
          wholeDairySales = [];
          wholeDairyPartners = [{ id: 'partner-1', name: 'Wholesale buyer', creditBalance: 0 }];
          populateWholeDairyPartners('partner-1');
          document.getElementById('whole-dairy-sale-date').value = '2026-01-02';
          handleWholeDairySaleDateChange();
          check(document.getElementById('whole-milk-stock-cow').textContent === '5.00 लि.', 'Historical available milk did not subtract retail sales for the selected date and shift');
          check(document.getElementById('whole-report-filter').value === 'date', 'Changing the wholesale sale date did not select its date report');
          document.getElementById('whole-dairy-name').value = 'partner-1';
          document.getElementById('whole-dairy-milk-type').value = 'गाय';
          document.getElementById('whole-dairy-pay-type').value = 'Cash';
          document.getElementById('whole-dairy-liters').value = '4';
          document.getElementById('whole-dairy-rate').value = '55';
          saveWholeDairySale({ preventDefault() {} });
          check(wholeDairySales.length === 1 && wholeDairySales[0].date === '02/01/2026', 'Backdated wholesale bill did not retain the selected date');
          check(document.getElementById('whole-milk-stock-cow').textContent === '1.00 लि.', 'Backdated wholesale sale did not update remaining milk for that day');
          check(document.querySelector('#whole-dairy-table-tbody').textContent.includes('Wholesale buyer'), 'Backdated wholesale sale did not appear in the selected-date report');
          const oldDate = '2026-01-02';
          collectionDate.value = oldDate;
          collectionDate.dispatchEvent(new Event('change', { bubbles: true }));
          currentShift = 'सकाळ';
          farmers = [{ code: 101, name: 'Test Farmer', loanBalance: 0, savingsBalance: 0 }];
          collections = [];
          loans = [];
          fill(code, '101'); fill(liters, '4'); fill(fat, '6.5'); submit();
          check(collections.length === 1 && collections[0].date === '02/01/2026', 'Backdated collection was not saved on the selected date');
          check(document.querySelector('#recent-collection-tbody button[data-onclick^="editCollection"]'), 'Backdated edit action is missing');
          const oldId = collections[0].id;
          editCollection(oldId);
          fill(liters, '5'); submit();
          check(collections.length === 1 && collections[0].date === '02/01/2026' && collections[0].liters === 5, 'Editing changed the historical date or did not save');
          fill(code, '101'); fill(liters, '2'); fill(fat, '6.5'); submit();
          check(collections.length === 1, 'Duplicate historical collection was allowed');
          result.textContent = 'SMOKE_RESULT:PASS';
        } catch (error) { result.textContent = 'SMOKE_RESULT:FAIL ' + error.stack; }
      }, 20);
    } catch (error) { result.textContent = 'SMOKE_RESULT:FAIL ' + error.stack; }
    }
  `;
  const html = template
    .replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/, '')
    .replace('<!-- GAYATRI_STYLES -->', '<style>.hidden{display:none!important}</style>')
    .replace('<!-- GAYATRI_SCRIPT -->', `<script>${source}</script><script>${smoke}</script>`);
  const file = join(temp, 'smoke.html');
  await writeFile(file, html);
  const chrome = process.env.CHROME_PATH || (process.platform === 'win32'
    ? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
    : process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : 'google-chrome');
  const sampleOutput = process.env.GAYATRI_PRINT_SAMPLE_OUTPUT;
  const run = spawnSync(chrome, ['--headless=new', ...(process.env.CHROME_NO_SANDBOX ? ['--no-sandbox'] : []), '--disable-gpu', '--no-first-run', '--no-default-browser-check', `--user-data-dir=${join(temp, 'profile')}`, '--virtual-time-budget=1000', '--dump-dom', `${pathToFileURL(file).href}${sampleOutput ? '?print-sample' : ''}`], { encoding: 'utf8', timeout: 30000, maxBuffer: 20_000_000 });
  const renderedResult = run.stdout.match(/<pre id="smoke-result"[^>]*>([^<]*)<\/pre>/)?.[1];
  const outcome = renderedResult?.startsWith('SMOKE_RESULT:') ? renderedResult : `NO_RESULT: ${run.error?.message || `exit ${run.status}; stdout ${run.stdout.slice(-400)}; stderr ${run.stderr.slice(-1000)}`}`;
  console.log(outcome);
  if (outcome !== 'SMOKE_RESULT:PASS') process.exitCode = 1;
  if (outcome === 'SMOKE_RESULT:PASS' && sampleOutput) {
    const encoded = run.stdout.match(/data-print-sample="([A-Za-z0-9+/=]+)"/)?.[1];
    if (!encoded) throw new Error(`The bill sample was not generated: ${run.stdout.slice(-500)}`);
    const samples = [
      { encoded, output: sampleOutput, name: '10-day' },
      { encoded: run.stdout.match(/data-receipt-sample="([A-Za-z0-9+/=]+)"/)?.[1], output: join(sampleOutput, '..', 'Demo-Collection-Receipt-75mm.pdf'), name: 'collection' },
      { encoded: run.stdout.match(/data-sale-sample="([A-Za-z0-9+/=]+)"/)?.[1], output: join(sampleOutput, '..', 'Demo-Sale-Receipt-75mm.pdf'), name: 'sale' },
    ];
    for (const sample of samples) {
      if (!sample.encoded) throw new Error(`The ${sample.name} sample was not generated.`);
      const sampleHtml = join(temp, `${sample.name}.html`);
      await writeFile(sampleHtml, Buffer.from(sample.encoded, 'base64'));
      if (process.env.GAYATRI_RECEIPT_HTML_DIR && sample.name !== '10-day') {
        await writeFile(join(process.env.GAYATRI_RECEIPT_HTML_DIR, `legacy-${sample.name}.html`), Buffer.from(sample.encoded, 'base64'));
      }
      const printed = spawnSync(chrome, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', `--user-data-dir=${join(temp, `${sample.name}-profile`)}`, `--print-to-pdf=${sample.output}`, '--no-pdf-header-footer', pathToFileURL(sampleHtml).href], { encoding: 'utf8', timeout: 30000 });
      if (printed.status !== 0) throw new Error(`Could not render the ${sample.name} sample: ${printed.stderr.slice(-1000)}`);
    }
    console.log(`PRINT_SAMPLE:${sampleOutput}`);
  }
} finally {
  await rm(temp, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 });
}
