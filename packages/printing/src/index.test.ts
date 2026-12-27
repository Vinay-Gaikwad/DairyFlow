import { describe, expect, it } from 'vitest';
import { renderCollectionReportHtml, renderDailyReceiptHtml, renderMilkSaleReceiptHtml, renderSettlementStatementHtml, settlementStatementPageSize } from './index.js';

describe('renderDailyReceiptHtml', () => {
  it('starts with an escaped dairy heading and includes collection details', () => {
    const html = renderDailyReceiptHtml({
      dairyName: '<img src=x onerror=alert(1)>',
      dairyCode: 'DEMO-1',
      date: '29/09/2026',
      time: '06:00',
      receiptNumber: 'DF-0001',
      customerCode: 'C-1',
      customerName: 'Test customer',
      shift: 'Morning',
      milkType: 'Cow',
      quantityLiters: '1.000',
      fat: '3.500',
      snf: null,
      clr: null,
      rate: '30.00',
      grossAmount: '30.00',
      reduction: '0.00',
      loanRecovery: '0.00',
      bonus: '0.00',
      netAmount: '30.00',
      footerMessage: 'Thank you',
    });
    expect(html).toContain('@page{size:75mm 90mm');
    expect(html).toContain('height:90mm;margin:0;padding:0;overflow:hidden');
    expect(html).toContain("दिनांक / वेळ");
    expect(html.indexOf('दिनांक / वेळ')).toBeLessThan(html.indexOf('पावती क्रमांक'));
    expect(html).not.toContain('DEMO-1');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(html).not.toContain('<img src=x');
  });
});

describe('renderMilkSaleReceiptHtml', () => {
  it('starts with an escaped dairy heading and includes sale details', () => {
    const html = renderMilkSaleReceiptHtml({
      dairyName: '<Dairy>',
      dairyCode: '9011',
      receiptNumber: 'S-20261020-12345678-0001',
      date: '20/10/2026',
      time: '09:30 PM',
      milkType: 'BUFFALO',
      quantityLiters: '2.000',
      rate: '65.00',
      totalAmount: '130.00',
      note: '<test>',
    });
    expect(html).toContain('@page{size:75mm 90mm');
    expect(html).toContain('height:90mm;margin:0;padding:0;overflow:hidden');
    expect(html.indexOf('दिनांक / वेळ')).toBeLessThan(html.indexOf('पावती क्रमांक'));
    expect(html).toContain('म्हशीचे दूध');
    expect(html).not.toContain('9011');
    expect(html).toContain('&lt;Dairy&gt;');
    expect(html).toContain('&lt;test&gt;');
    expect(html).not.toContain('<Dairy>');
  });
});

describe('renderSettlementStatementHtml', () => {
  it('targets A4 paper and escapes dairy, customer and table values', () => {
    const html = renderSettlementStatementHtml({
      dairyName: '<Dairy>',
      dairyCode: 'DF-01',
      billNumber: 'DF-1001',
      customerCode: '001',
      customerName: '<Customer>',
      customerAddress: null,
      customerMobile: null,
      startsOn: '01/09/2026',
      endsOn: '10/09/2026',
      generatedAt: '10/10/2026, 06:30:15',
      totalLiters: '12.000',
      grossAmount: '360.00',
      bonus: '0.00',
      reductions: '0.00',
      loanRecovery: '10.00',
      otherAdjustment: '0.00',
      netPayable: '350.00',
      previousBalance: '0.00',
      paymentsReceived: '50.00',
      balanceDue: '300.00',
      lines: [
        {
          date: '01/09/2026',
          shift: 'Morning',
          milkType: 'Cow',
          quantityLiters: '1.000',
          fat: '3.500',
          snf: null,
          clr: null,
          rate: '30.00',
          grossAmount: '30.00',
          reduction: '10.00',
          bonus: '0.00',
          note: null,
          netAmount: '30.00',
        },
      ],
      footerMessage: 'Thank you',
    });
    expect(html).toContain('@page{size:297mm 210mm;margin:5mm');
    expect(settlementStatementPageSize({
      dairyName: 'Dairy', dairyCode: '1', billNumber: '1', customerCode: '1', customerName: 'Customer',
      customerAddress: null, customerMobile: null, startsOn: '01/09', endsOn: '10/09', generatedAt: '',
      totalLiters: '1', grossAmount: '1', bonus: '0', reductions: '0', loanRecovery: '0', otherAdjustment: '0',
      netPayable: '1', previousBalance: '0', paymentsReceived: '0', balanceDue: '1', footerMessage: '',
      lines: Array.from({ length: 10 }, (_, index) => ({ date: `0${index + 1}`, shift: 'Morning', milkType: 'Cow',
        quantityLiters: '1', fat: '3', snf: null, clr: null, rate: '30', grossAmount: '30', reduction: '0', bonus: '0', note: null, netAmount: '30' })),
    })).toEqual({ width: 297_000, height: 210_000 });
    expect(html).toContain('सकाळ');
    expect(html).toContain('कपात (₹)');
    expect(html).toContain('&lt;Dairy&gt;');
    expect(html).toContain('&lt;Customer&gt;');
    expect(html).toContain('तयार दिनांक: 10/10/2026, 06:30:15');
    expect(html).not.toContain('Loan recovery');
    expect(html).not.toContain('<Customer>');
  });
});

describe('renderCollectionReportHtml', () => {
  it('renders a Marathi report table with reduction, bonus and CLR columns', () => {
    const html = renderCollectionReportHtml({
      dairyName: 'Vinay Dudh Dairy', dairyCode: '9011', periodLabel: 'Daily report',
      startsOn: '15/10/2026', endsOn: '15/10/2026', generatedAt: '15/10/2026, 18:30',
      rows: [{ receiptNumber: '1', date: '15/10/2026', time: '06:00 PM', customerCode: '1', customerName: 'Raju', shift: 'Evening', milkType: 'BUFFALO', quantityLiters: '2.000', fat: '6.0', snf: '8.5', clr: '29', rate: '60.00', grossAmount: '120.00', bonus: '0.00', reduction: '5.00', netAmount: '115.00' }],
      totalLiters: '2.000', grossAmount: '120.00', bonus: '0.00', reduction: '5.00', netAmount: '115.00',
    });
    expect(html).toContain('<html lang="mr">');
    expect(html).toContain('पावती');
    expect(html).toContain('कपात');
    expect(html).toContain('बोनस');
    expect(html).toContain('CLR');
    expect(html).not.toContain('<th>Receipt</th>');
  });
});
