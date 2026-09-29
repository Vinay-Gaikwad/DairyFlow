import { describe, expect, it } from 'vitest';
import { renderDailyReceiptHtml, renderSettlementStatementHtml } from './index.js';

describe('renderDailyReceiptHtml', () => {
  it('targets 2 by 2 inches and escapes untrusted names', () => {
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
    expect(html).toContain('@page{size:2in 2in');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(html).not.toContain('<img src=x');
  });
});

describe('renderSettlementStatementHtml', () => {
  it('targets A5 and escapes dairy, customer and table values', () => {
    const html = renderSettlementStatementHtml({
      dairyName: '<Dairy>', dairyCode: 'DF-01', billNumber: 'DF-1001',
      customerCode: '001', customerName: '<Customer>', customerAddress: null, customerMobile: null,
      startsOn: '01/09/2026', endsOn: '10/09/2026', totalLiters: '12.000', grossAmount: '360.00',
      bonus: '0.00', reductions: '0.00', loanRecovery: '10.00', otherAdjustment: '0.00',
      netPayable: '350.00', previousBalance: '0.00', paymentsReceived: '50.00', balanceDue: '300.00',
      lines: [{ date: '01/09/2026', shift: 'Morning', milkType: 'Cow', quantityLiters: '1.000', fat: '3.500', snf: null, rate: '30.00', grossAmount: '30.00', netAmount: '30.00' }],
      footerMessage: 'Thank you',
    });
    expect(html).toContain('@page{size:A5 portrait');
    expect(html).toContain('&lt;Dairy&gt;');
    expect(html).toContain('&lt;Customer&gt;');
    expect(html).not.toContain('<Customer>');
  });
});
