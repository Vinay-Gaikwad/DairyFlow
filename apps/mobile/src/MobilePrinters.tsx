import { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import { LocalizedText as Text } from './localization';
import * as Print from 'expo-print';
import { Check, Printer } from 'lucide-react-native';
import type { DairySession } from '@dairyflow/shared';
import { printReceiptHtml } from './receipt-print';

export function MobilePrinters({ session }: { session: DairySession }) {
  const [working, setWorking] = useState<'RECEIPT' | 'A5' | null>(null);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const printTest = async (format: 'RECEIPT' | 'A5') => {
    setWorking(format); setError(''); setMessage('');
    try {
      const html = format === 'RECEIPT' ? receiptTestHtml(session) : a5TestHtml(session);
      if (format === 'RECEIPT') await printReceiptHtml(html);
      else await Print.printAsync({ html });
      setMessage(format === 'RECEIPT'
        ? 'The 75 × 90 mm receipt test opened in Android Print. Choose an installed printer or Save as PDF.'
        : 'The A5 test page opened in Android Print. Choose an installed printer or Save as PDF.');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'The Android print dialog could not be opened.');
    } finally { setWorking(null); }
  };

  return <View style={styles.panel}>
    <View style={styles.heading}><View style={styles.icon}><Printer color="#405dec" size={18} /></View><View style={styles.headingCopy}><Text style={styles.title}>Android printers</Text><Text style={styles.subtitle}>Print destinations are selected by Android’s system print dialog.</Text></View></View>
    <View style={styles.info}><Text style={styles.infoTitle}>Use the Android print service</Text><Text style={styles.infoBody}>Connect a printer or install its Android print service in system settings. DairyFlow opens the standard print dialog for receipts, reports, and A5 bills; Android lets you choose the printer or save a PDF.</Text></View>
    <View style={styles.testHeading}><Text style={styles.sectionTitle}>Test print layouts</Text><Text style={styles.subtitle}>Test pages contain dairy details only and no customer data.</Text></View>
    <Pressable accessibilityRole="button" disabled={working !== null} onPress={() => void printTest('RECEIPT')} style={[styles.testButton, working !== null && styles.disabled]}>
      {working === 'RECEIPT' ? <ActivityIndicator color="#425ff0" /> : <Printer color="#425ff0" size={17} />}
      <View style={styles.buttonCopy}><Text style={styles.buttonTitle}>Test 75 × 90 mm receipt</Text><Text style={styles.buttonDetail}>75 mm paper width · 90 mm page height</Text></View>
    </Pressable>
    <Pressable accessibilityRole="button" disabled={working !== null} onPress={() => void printTest('A5')} style={[styles.testButton, working !== null && styles.disabled]}>
      {working === 'A5' ? <ActivityIndicator color="#425ff0" /> : <Printer color="#425ff0" size={17} />}
      <View style={styles.buttonCopy}><Text style={styles.buttonTitle}>Test A5 portrait</Text><Text style={styles.buttonDetail}>148 × 210 mm page setup</Text></View>
    </Pressable>
    {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
    {message ? <View style={styles.success}><Check color="#287d55" size={15} /><Text style={styles.successText}>{message}</Text></View> : null}
    <Text style={styles.note}>Bluetooth ESC/POS printers require a native Android adapter and are not exposed as a supported destination yet. Use a printer available through Android system printing.</Text>
  </View>;
}

function receiptTestHtml(session: DairySession): string {
  const name = escapeHtml(session.dairyName);
  const code = escapeHtml(session.dairyCode);
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>DairyFlow receipt print test</title><style>@page{size:75mm 90mm;margin:0}*{box-sizing:border-box}html,body{margin:0;padding:0;width:75mm;font-family:Arial,sans-serif;color:#111}.test{width:73mm;height:88mm;margin:1mm auto;border:1px dashed #555;padding:2mm;text-align:center}.name{font-size:9pt;font-weight:bold;overflow-wrap:anywhere}.code{font-size:6pt;margin:3px 0 7px}.label{font-size:7pt;border-top:1px dashed #555;padding-top:5px}.mark{font-size:6pt;margin-top:5px;color:#555}</style></head><body><main class="test"><div class="name">${name}</div><div class="code">DAIRY CODE ${code}</div><div class="label">DAIRYFLOW PRINT TEST<br>75 × 90 mm receipt</div><div class="mark">No customer data</div></main></body></html>`;
}

function a5TestHtml(session: DairySession): string {
  const name = escapeHtml(session.dairyName);
  const code = escapeHtml(session.dairyCode);
  return `<!doctype html><html><head><meta charset="utf-8"><title>DairyFlow A5 print test</title><style>@page{size:A5 portrait;margin:12mm}*{box-sizing:border-box}body{font-family:Arial,sans-serif;color:#243247;margin:0}.page{height:184mm;border:1px solid #dce2eb;padding:12mm;display:flex;flex-direction:column;justify-content:space-between}.header{border-bottom:2px solid #34435b;padding-bottom:6mm}.name{font-size:18pt;font-weight:bold}.code{font-size:9pt;color:#718096;margin-top:3mm}.body{font-size:12pt}.footer{border-top:1px solid #dce2eb;padding-top:4mm;text-align:center;font-size:9pt;color:#718096}</style></head><body><main class="page"><header class="header"><div class="name">${name}</div><div class="code">DAIRY CODE ${code}</div></header><section class="body"><strong>DAIRYFLOW PRINT TEST</strong><p>A5 portrait · 148 × 210 mm</p><p>Check page orientation and margins.</p></section><footer class="footer">Test page · no customer or financial data</footer></main></body></html>`;
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character] ?? character);
}

const styles = StyleSheet.create({
  panel: { padding: 15, borderRadius: 13, borderWidth: 1, borderColor: '#e8ecf2', backgroundColor: '#fff' }, heading: { flexDirection: 'row', alignItems: 'center', gap: 10 }, icon: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center', borderRadius: 10, backgroundColor: '#eef2ff' }, headingCopy: { flex: 1 }, title: { color: '#202d45', fontSize: 16, fontWeight: '800' }, subtitle: { color: '#8793a6', fontSize: 10, lineHeight: 15, marginTop: 5 }, info: { padding: 11, marginTop: 13, borderRadius: 9, backgroundColor: '#f6f8fc' }, infoTitle: { color: '#354158', fontSize: 10, fontWeight: '800' }, infoBody: { color: '#7d899d', fontSize: 9, lineHeight: 14, marginTop: 5 }, testHeading: { marginTop: 16, marginBottom: 5 }, sectionTitle: { color: '#354158', fontSize: 11, fontWeight: '800' }, testButton: { minHeight: 62, flexDirection: 'row', alignItems: 'center', gap: 10, padding: 10, marginTop: 8, borderWidth: 1, borderColor: '#e6eaf2', borderRadius: 9, backgroundColor: '#fff' }, buttonCopy: { flex: 1 }, buttonTitle: { color: '#354158', fontSize: 10, fontWeight: '700' }, buttonDetail: { color: '#8793a6', fontSize: 8, marginTop: 4 }, disabled: { opacity: .55 }, error: { color: '#ad4b4b', fontSize: 10, lineHeight: 15, marginTop: 11 }, success: { flexDirection: 'row', alignItems: 'flex-start', gap: 6, padding: 9, borderRadius: 8, backgroundColor: '#f0f8f2', marginTop: 10 }, successText: { flex: 1, color: '#287d55', fontSize: 9, lineHeight: 14 }, note: { color: '#8c96a6', fontSize: 8, lineHeight: 13, marginTop: 12 },
});
