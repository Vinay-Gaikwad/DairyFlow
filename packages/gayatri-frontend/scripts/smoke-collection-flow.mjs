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
    const check = (ok, message) => { if (!ok) throw new Error(message); };
    const chartCheck = makeRateChart({ minFat: 40, maxFat: 42 }, (fatValue) => ({ snf: fatValue, rate: fatValue * 11 }));
    check(chartCheck.rows.length === 3, 'FAT chart did not generate one row per FAT step');
    check(makeRateChart({ minFat: 0, maxFat: 200 }).rows.length === 201, 'Full allowed FAT range was artificially limited');
    check(rateFromChart(chartCheck, 3.9, 3.9) === 44, 'Below-minimum FAT did not clamp to the first rate');
    check(rateFromChart(chartCheck, 4.1, 4.1) === 45.1, 'FAT/SNF pair did not select its matching row');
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
      fill(code, '101'); fill(liters, '2'); fill(fat, '6.5'); submit();
      check(collections.length === 1, 'First collection was not saved');
      check(farmers[0].loanBalance === 90 && loans.length === 1, 'First loan recovery was not recorded');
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
          check(collections[0].rate === 45.2 && collections[0].gross === 135.6, 'Backdated chart did not recalculate saved collections');
          check(saleRatesConfig.cow === 55 && saleRatesConfig.buff === 75, 'Purchase chart save changed selling rates');
          result.textContent = 'SMOKE_RESULT:PASS';
        } catch (error) { result.textContent = 'SMOKE_RESULT:FAIL ' + error.stack; }
      }, 20);
    } catch (error) { result.textContent = 'SMOKE_RESULT:FAIL ' + error.stack; }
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
  const run = spawnSync(chrome, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', `--user-data-dir=${join(temp, 'profile')}`, '--virtual-time-budget=1000', '--dump-dom', pathToFileURL(file).href], { encoding: 'utf8', timeout: 30000 });
  const outcome = run.stdout.match(/SMOKE_RESULT:(PASS|FAIL[^<]*)/)?.[0] || `NO_RESULT: ${run.stderr.slice(-1000)}`;
  console.log(outcome);
  if (outcome !== 'SMOKE_RESULT:PASS') process.exitCode = 1;
} finally {
  await rm(temp, { recursive: true, force: true });
}
