import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import { LocalizedText as Text, LocalizedInput as TextInput } from './localization';
import * as Network from 'expo-network';
import * as SecureStore from 'expo-secure-store';
import { Check, RefreshCw, Save } from 'lucide-react-native';
import { dairySettingsSchema, type DairySettings } from '@dairyflow/validation';
import type { DairySession } from '@dairyflow/shared';
import { supabase } from './supabase';

interface DairySettingsRow {
  name: string; dairy_code: string; owner_name: string | null; mobile: string | null;
  address: string | null; timezone: string; footer_message: string | null; billing_mode: 'TEN_DAY' | 'CUSTOM';
}

const blankSettings: DairySettings = { name: '', ownerName: '', mobile: '', address: '', timezone: 'Asia/Kolkata', footerMessage: '', billingMode: 'TEN_DAY' };
const sessionKey = 'dairyflow.active-context';

export function MobileSettings({ session, onSessionUpdated }: { session: DairySession; onSessionUpdated: (value: DairySession) => void }) {
  const [settings, setSettings] = useState<DairySettings>(blankSettings);
  const [dairyCode, setDairyCode] = useState(session.dairyCode);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [online, setOnline] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const isOwner = session.role === 'OWNER';

  useEffect(() => {
    let active = true;
    void (async () => {
      const network = await Network.getNetworkStateAsync().catch(() => null);
      if (!active) return;
      const connected = Boolean(network?.isConnected && network.isInternetReachable !== false);
      setOnline(connected);
      if (!connected || !supabase) {
        setError('Shared dairy settings need a server connection.');
        setLoading(false);
        return;
      }
      try {
        const { data, error: queryError } = await supabase.rpc('get_dairy_settings', { p_dairy_id: session.dairyId });
        if (queryError) throw new Error(queryError.code === '42501' ? 'Only the dairy owner can view shared settings.' : 'Dairy settings could not be loaded.');
        const row = (Array.isArray(data) ? data[0] : data) as DairySettingsRow | null;
        if (!row) throw new Error('No active dairy settings were returned.');
        if (!active) return;
        setDairyCode(row.dairy_code);
        setSettings({ name: row.name, ownerName: row.owner_name ?? '', mobile: row.mobile ?? '', address: row.address ?? '', timezone: row.timezone, footerMessage: row.footer_message ?? '', billingMode: row.billing_mode });
        setError('');
      } catch (reason) {
        if (active) setError(reason instanceof Error ? reason.message : 'Dairy settings could not be loaded.');
      } finally { if (active) setLoading(false); }
    })();
    return () => { active = false; };
  }, [session.dairyId]);

  const update = (key: keyof DairySettings, value: string) => setSettings((current) => ({ ...current, [key]: value }));
  const save = async () => {
    const parsed = dairySettingsSchema.safeParse(settings);
    if (!parsed.success) { setError(parsed.error.issues[0]?.message ?? 'Check the dairy settings.'); return; }
    const network = await Network.getNetworkStateAsync().catch(() => null);
    const connected = Boolean(network?.isConnected && network.isInternetReachable !== false);
    setOnline(connected);
    if (!isOwner) { setError('Only the dairy owner can change shared settings.'); return; }
    if (!supabase || !connected) { setError('Connect to the dairy backend before saving settings.'); return; }
    setSaving(true); setError(''); setMessage('');
    try {
      const value = parsed.data;
      const { data, error: saveError } = await supabase.rpc('update_dairy_settings', {
        p_dairy_id: session.dairyId, p_name: value.name, p_owner_name: value.ownerName,
        p_mobile: value.mobile, p_address: value.address, p_timezone: value.timezone,
        p_footer_message: value.footerMessage, p_billing_mode: value.billingMode,
      });
      if (saveError) throw new Error(saveError.code === '42501' ? 'Only the dairy owner can change shared settings.' : 'Dairy settings could not be saved.');
      const row = (Array.isArray(data) ? data[0] : data) as DairySettingsRow | null;
      if (!row) throw new Error('The server did not confirm the settings update.');
      const nextSession: DairySession = { ...session, dairyName: row.name, dairyCode: row.dairy_code, dairyFooterMessage: row.footer_message ?? undefined, dairyTimezone: row.timezone, billingMode: row.billing_mode };
      await SecureStore.setItemAsync(sessionKey, JSON.stringify({ ...nextSession, lastVerifiedAt: new Date().toISOString() }));
      onSessionUpdated(nextSession);
      setDairyCode(row.dairy_code);
      setSettings({ name: row.name, ownerName: row.owner_name ?? '', mobile: row.mobile ?? '', address: row.address ?? '', timezone: row.timezone, footerMessage: row.footer_message ?? '', billingMode: row.billing_mode });
      setMessage('Dairy settings saved. Future bills and print templates will use the updated values.');
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Dairy settings could not be saved.'); }
    finally { setSaving(false); }
  };

  return <View style={styles.panel}>
    <View style={styles.heading}><View style={styles.headingCopy}><Text style={styles.title}>Dairy settings</Text><Text style={styles.subtitle}>Tenant identity and settlement behavior. Changes are audited by the server.</Text></View><RefreshCw color={online ? '#2b9860' : '#b58437'} size={17} /></View>
    {loading ? <View style={styles.loading}><ActivityIndicator color="#425ff0" /><Text style={styles.subtitle}>Loading shared settings…</Text></View> : <>
      {!isOwner ? <Text style={styles.notice}>Settings are read and changed by the dairy owner. Your access role is {session.role.toLowerCase()}.</Text> : null}
      <Field label="Dairy name" value={settings.name} maxLength={120} editable={isOwner} onChange={(value) => update('name', value)} />
      <Field label="Dairy code · fixed tenant identifier" value={dairyCode} editable={false} onChange={() => undefined} />
      <Field label="Owner / contact name" value={settings.ownerName} maxLength={120} editable={isOwner} onChange={(value) => update('ownerName', value)} />
      <Field label="Dairy mobile" value={settings.mobile} maxLength={32} keyboardType="phone-pad" editable={isOwner} onChange={(value) => update('mobile', value)} />
      <Field label="Timezone · IANA" value={settings.timezone} maxLength={64} editable={isOwner} onChange={(value) => update('timezone', value)} />
      <Field label="Receipt footer" value={settings.footerMessage} maxLength={120} editable={isOwner} onChange={(value) => update('footerMessage', value)} />
      <Field label="Address" value={settings.address} maxLength={500} editable={isOwner} multiline onChange={(value) => update('address', value)} />
      <Text style={styles.section}>Billing periods</Text><Text style={styles.help}>Standard mode uses 1–10, 11–20 and 21–month-end. Custom ranges are overlap-checked on the server.</Text>
      <View style={styles.choiceRow}>{(['TEN_DAY', 'CUSTOM'] as const).map((mode) => <Pressable key={mode} accessibilityRole="radio" accessibilityState={{ selected: settings.billingMode === mode, disabled: !isOwner }} disabled={!isOwner} onPress={() => update('billingMode', mode)} style={[styles.choice, settings.billingMode === mode && styles.choiceActive, !isOwner && styles.readOnly]}><Text style={[styles.choiceText, settings.billingMode === mode && styles.choiceTextActive]}>{mode === 'TEN_DAY' ? '10-day periods' : 'Custom ranges'}</Text></Pressable>)}</View>
      {settings.billingMode === 'CUSTOM' ? <Text style={styles.help}>A finalized bill keeps its original period and snapshot if future settings change.</Text> : null}
      {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
      {message ? <View style={styles.success}><Check color="#287d55" size={15} /><Text style={styles.successText}>{message}</Text></View> : null}
      {isOwner ? <Pressable disabled={saving || loading || !online} onPress={() => void save()} style={[styles.save, (saving || loading || !online) && styles.disabled]}><Save color="#fff" size={16} /><Text style={styles.saveText}>{saving ? 'Saving…' : 'Save dairy settings'}</Text></Pressable> : null}
    </>}
  </View>;
}

function Field({ label, value, maxLength, editable, multiline, keyboardType, onChange }: { label: string; value: string; maxLength?: number; editable: boolean; multiline?: boolean; keyboardType?: 'default' | 'phone-pad'; onChange: (value: string) => void }) {
  return <View style={styles.field}><Text style={styles.label}>{label}</Text><TextInput accessibilityLabel={label} value={value} maxLength={maxLength} editable={editable} multiline={multiline} keyboardType={keyboardType} onChangeText={onChange} style={[styles.input, !editable && styles.readOnly, multiline && styles.multiline]} /></View>;
}

const styles = StyleSheet.create({
  panel: { padding: 15, borderRadius: 13, borderWidth: 1, borderColor: '#e8ecf2', backgroundColor: '#fff' }, heading: { flexDirection: 'row', alignItems: 'center', gap: 9 }, headingCopy: { flex: 1 }, title: { color: '#202d45', fontSize: 16, fontWeight: '800' }, subtitle: { color: '#8793a6', fontSize: 10, lineHeight: 15, marginTop: 5 },
  loading: { minHeight: 120, alignItems: 'center', justifyContent: 'center', gap: 8 }, notice: { color: '#79633d', backgroundColor: '#fff8eb', borderRadius: 8, padding: 10, fontSize: 9, lineHeight: 14, marginTop: 12 }, field: { marginTop: 11 }, label: { color: '#56647b', fontSize: 9, fontWeight: '700', marginBottom: 5 }, input: { minHeight: 42, borderRadius: 8, borderWidth: 1, borderColor: '#dfe4ec', paddingHorizontal: 10, paddingVertical: 8, color: '#1b263d', fontSize: 11, backgroundColor: '#fff' }, readOnly: { backgroundColor: '#f4f6f9', color: '#8590a1' }, multiline: { minHeight: 72, textAlignVertical: 'top' }, section: { color: '#33425a', fontSize: 11, fontWeight: '800', marginTop: 16 }, help: { color: '#8793a6', fontSize: 9, lineHeight: 14, marginTop: 5 }, choiceRow: { flexDirection: 'row', gap: 7, marginTop: 9 }, choice: { minHeight: 40, flex: 1, alignItems: 'center', justifyContent: 'center', borderRadius: 8, backgroundColor: '#f4f6f9', borderWidth: 1, borderColor: '#e6eaf1' }, choiceActive: { backgroundColor: '#edf1ff', borderColor: '#dce3ff' }, choiceText: { color: '#758198', fontSize: 9, fontWeight: '700' }, choiceTextActive: { color: '#3b58e7' }, error: { color: '#ad4b4b', fontSize: 10, lineHeight: 15, marginTop: 11 }, success: { flexDirection: 'row', alignItems: 'center', gap: 6, padding: 9, borderRadius: 8, backgroundColor: '#f0f8f2', marginTop: 10 }, successText: { flex: 1, color: '#287d55', fontSize: 9, lineHeight: 14 }, save: { minHeight: 45, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7, marginTop: 13, borderRadius: 9, backgroundColor: '#365cf5' }, saveText: { color: '#fff', fontSize: 10, fontWeight: '700' }, disabled: { opacity: .5 },
});
