import { NativeModules } from 'react-native';
import * as Print from 'expo-print';

export const RECEIPT_WIDTH_POINTS = 213;
export const RECEIPT_HEIGHT_POINTS = 255;

export async function saveReceiptPdf(html: string): Promise<string> {
  const pdf = await Print.printToFileAsync({ html, width: RECEIPT_WIDTH_POINTS, height: RECEIPT_HEIGHT_POINTS });
  if (pdf.numberOfPages !== 1) throw new Error('The receipt must fit on one 75 × 90 mm page.');
  return pdf.uri;
}

/** Print a PDF whose media box and Android print media both measure 75 x 90 mm. */
export async function printReceiptHtml(html: string): Promise<void> {
  const uri = await saveReceiptPdf(html);
  const printer = NativeModules.GayatriReceiptPrinter as { printPdf?: (uri: string) => Promise<void> } | undefined;
  if (!printer?.printPdf) throw new Error('The 75 × 90 mm receipt printer is unavailable. Update the app.');
  await printer.printPdf(uri);
}

export async function renderBillPdf(html: string): Promise<{ uri: string; pages: number }> {
  const printer = NativeModules.GayatriReceiptPrinter as {
    renderBillPdf?: (document: string) => Promise<{ uri: string; pages: number }>;
  } | undefined;
  if (!printer?.renderBillPdf) throw new Error('The bill PDF service is unavailable. Update the app.');
  return printer.renderBillPdf(html);
}

export async function printBillPdf(uri: string, pages: number): Promise<void> {
  const printer = NativeModules.GayatriReceiptPrinter as {
    printBillPdf?: (file: string, pageCount: number) => Promise<void>;
  } | undefined;
  if (!printer?.printBillPdf) throw new Error('The bill printer is unavailable. Update the app.');
  await printer.printBillPdf(uri, pages);
}
