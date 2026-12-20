import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import { LocalizedText as Text, LocalizedInput as TextInput } from './localization';
import * as Network from 'expo-network';
import * as SecureStore from 'expo-secure-store';
import { Check, Plus, RefreshCw, Save, ShieldCheck, UserRound } from 'lucide-react-native';
import { dairyProfileSchema, dairyUserGrantSchema, type DairyUserGrant } from '@dairyflow/validation';
import type { DairySession } from '@dairyflow/shared';
import { supabase } from './supabase';

type Role = 'OWNER' | 'MANAGER' | 'OPERATOR';
interface DairyUserRow { user_id: string; phone: string | null; display_name: string | null; role: Role; active: boolean; created_at: string }
const blankGrant: DairyUserGrant = { phone: '', displayName: '', role: 'OPERATOR' };
const sessionKey = 'dairyflow.active-context';

export function MobileUsersProfile({ session, onSessionUpdated }: { session: DairySession; onSessionUpdated: (value: DairySession) => void }) {
  const [displayName, setDisplayName] = useState(session.userName ?? '');
  const [grant, setGrant] = useState<DairyUserGrant>(blankGrant);
  const [members, setMembers] = useState<readonly DairyUserRow[]>([]);
  const [loading, setLoading] = useState(session.role === 'OWNER');
  const [busy, setBusy] = useState(false);
  const [online, setOnline] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const isOwner = session.role === 'OWNER';

  const readOnline = useCallback(async () => {
    const network = await Network.getNetworkStateAsync().catch(() => null);
    const connected = Boolean(network?.isConnected && network.isInternetReachable !== false && supabase);
    setOnline(connected);
    return connected;
  }, []);

  const loadUsers = useCallback(async () => {
    if (!isOwner || !supabase || !(await readOnline())) { setLoading(false); return; }
    setLoading(true); setError('');
    try {
      const { data, error: queryError } = await supabase.rpc('list_dairy_users', { p_dairy_id: session.dairyId });
      if (queryError) throw new Error('Dairy user access could not be loaded.');
      const rows = (data ?? []) as unknown as DairyUserRow[];
      setMembers(rows);
      const profile = rows.find((row) => row.user_id === session.userId)?.display_name;
      if (profile) setDisplayName(profile);
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Dairy user access could not be loaded.'); }
    finally { setLoading(false); }
  }, [isOwner, readOnline, session.dairyId, session.userId]);

  useEffect(() => {
    void readOnline();
    if (isOwner) { void loadUsers(); return; }
    let active = true;
    void (async () => {
      if (!supabase || !(await readOnline())) return;
      const { data } = await supabase.from('dairy_users').select('display_name').eq('dairy_id', session.dairyId).eq('user_id', session.userId).maybeSingle();
      if (active && data?.display_name) setDisplayName(data.display_name);
    })();
    return () => { active = false; };
  }, [isOwner, loadUsers, readOnline, session.dairyId, session.userId]);

  const saveProfile = async () => {
    const parsed = dairyProfileSchema.safeParse({ displayName });
    if (!parsed.success) { setError(parsed.error.issues[0]?.message ?? 'Enter a display name.'); return; }
    if (!supabase || !(await readOnline())) { setError('Connect to the dairy backend to update your profile.'); return; }
    setBusy(true); setError(''); setMessage('');
    try {
      const { data, error: updateError } = await supabase.rpc('update_my_dairy_profile', { p_dairy_id: session.dairyId, p_display_name: parsed.data.displayName });
      if (updateError) throw new Error('Your profile could not be updated.');
      const nextSession = { ...session, userName: String(data ?? parsed.data.displayName) };
      await SecureStore.setItemAsync(sessionKey, JSON.stringify({ ...nextSession, lastVerifiedAt: new Date().toISOString() }));
      onSessionUpdated(nextSession);
      setMessage('Your name was saved to this dairy profile.');
      if (isOwner) await loadUsers();
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Your profile could not be updated.'); }
    finally { setBusy(false); }
  };

  const addUser = async () => {
    const parsed = dairyUserGrantSchema.safeParse(grant);
    if (!parsed.success) { setError(parsed.error.issues[0]?.message ?? 'Check the user details.'); return; }
    if (!isOwner || !supabase || !(await readOnline())) { setError('Owner access and a server connection are required to grant membership.'); return; }
    setBusy(true); setError(''); setMessage('');
    try {
      const { error: grantError } = await supabase.rpc('grant_dairy_user_access', { p_dairy_id: session.dairyId, p_phone: parsed.data.phone, p_display_name: parsed.data.displayName, p_role: parsed.data.role });
      if (grantError) throw new Error(grantError.code === 'P0002' ? 'This phone must complete OTP verification in DairyFlow before access can be granted.' : 'Access could not be granted. Check the verified phone and role.');
      setMessage(`Access granted to ${parsed.data.displayName}.`);
      setGrant(blankGrant);
      await loadUsers();
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Access could not be granted.'); }
    finally { setBusy(false); }
  };

  const updateRole = async (user: DairyUserRow, role: Role) => {
    if (!isOwner || !supabase || user.role === role || !(await readOnline())) return;
    setBusy(true); setError(''); setMessage('');
    try {
      const { error: roleError } = await supabase.rpc('update_dairy_user_role', { p_dairy_id: session.dairyId, p_user_id: user.user_id, p_role: role });
      if (roleError) throw new Error(roleError.code === '23514' ? 'The dairy must keep at least one active owner.' : 'The user role could not be changed.');
      setMessage(`Role updated for ${user.display_name ?? user.phone ?? 'this member'}.`);
      await loadUsers();
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'The user role could not be changed.'); }
    finally { setBusy(false); }
  };

  const toggleActive = async (user: DairyUserRow) => {
    if (!isOwner || !supabase || user.user_id === session.userId || !(await readOnline())) return;
    setBusy(true); setError(''); setMessage('');
    try {
      const { error: updateError } = await supabase.rpc('set_dairy_user_active', { p_dairy_id: session.dairyId, p_user_id: user.user_id, p_active: !user.active });
      if (updateError) throw new Error(updateError.code === '23514' ? 'The dairy must keep at least one active owner.' : 'User access could not be updated.');
      setMessage(user.active ? 'User access suspended.' : 'User access restored.');
      await loadUsers();
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'User access could not be updated.'); }
    finally { setBusy(false); }
  };

  return <View style={styles.panel}>
    <View style={styles.heading}><View style={styles.headingCopy}><Text style={styles.title}>Users & profile</Text><Text style={styles.subtitle}>Profile and access are scoped to {session.dairyName}.</Text></View><Pressable accessibilityLabel="Refresh memberships" disabled={loading || !isOwner} onPress={() => void loadUsers()} style={styles.refresh}><RefreshCw color="#425ff0" size={16} /></Pressable></View>
    <View style={styles.sectionHeading}><UserRound color="#5268df" size={16} /><Text style={styles.sectionTitle}>Your profile · {session.role.toLowerCase()}</Text></View>
    <Field label="Display name" value={displayName} onChange={setDisplayName} editable />
    <Field label="Verified account ID" value={session.userId} onChange={() => undefined} editable={false} />
    <Pressable disabled={busy || !online} onPress={() => void saveProfile()} style={[styles.actionButton, (busy || !online) && styles.disabled]}><Save color="#fff" size={15} /><Text style={styles.actionText}>{busy ? 'Saving…' : 'Save profile'}</Text></Pressable>
    {isOwner ? <>
      <View style={styles.sectionHeading}><ShieldCheck color="#5268df" size={16} /><Text style={styles.sectionTitle}>Grant dairy access</Text></View>
      <Text style={styles.help}>The user must verify the phone with OTP in DairyFlow before the owner can grant access.</Text>
      <Field label="Verified phone · international format" value={grant.phone} onChange={(phone) => setGrant((value) => ({ ...value, phone }))} editable keyboardType="phone-pad" />
      <Field label="Display name" value={grant.displayName} onChange={(displayName) => setGrant((value) => ({ ...value, displayName }))} editable />
      <Text style={styles.label}>Role</Text><View style={styles.roles}>{(['OPERATOR', 'MANAGER', 'OWNER'] as const).map((role) => <Pressable key={role} accessibilityRole="radio" accessibilityState={{ selected: grant.role === role }} onPress={() => setGrant((value) => ({ ...value, role }))} style={[styles.rolePill, grant.role === role && styles.roleSelected]}><Text style={[styles.roleText, grant.role === role && styles.roleTextSelected]}>{role}</Text></Pressable>)}</View>
      <Pressable disabled={busy || !online} onPress={() => void addUser()} style={[styles.secondaryButton, (busy || !online) && styles.disabled]}><Plus color="#405dec" size={15} /><Text style={styles.secondaryText}>Grant access</Text></Pressable>
      <View style={styles.sectionHeading}><ShieldCheck color="#5268df" size={16} /><Text style={styles.sectionTitle}>Dairy memberships</Text></View>
      <Text style={styles.help}>Role and suspension changes are audited. The server preserves at least one active owner.</Text>
      {loading ? <View style={styles.loading}><ActivityIndicator color="#425ff0" /><Text style={styles.subtitle}>Loading dairy members…</Text></View> : members.length ? members.map((user) => <View key={user.user_id} style={styles.memberCard}>
        <View style={styles.memberTop}><View style={styles.memberNameWrap}><Text style={styles.memberName}>{user.display_name || 'Unnamed user'}{user.user_id === session.userId ? ' · You' : ''}</Text><Text style={styles.memberPhone}>{user.phone ?? 'Phone unavailable'}</Text></View><Text style={[styles.status, user.active ? styles.active : styles.inactive]}>{user.active ? 'Active' : 'Suspended'}</Text></View>
        <View style={styles.memberActions}>{(['OWNER', 'MANAGER', 'OPERATOR'] as const).map((role) => <Pressable key={role} accessibilityRole="radio" accessibilityState={{ selected: user.role === role, disabled: busy || !online || !user.active }} disabled={busy || !online || !user.active} onPress={() => void updateRole(user, role)} style={[styles.memberRole, user.role === role && styles.roleSelected, (busy || !online || !user.active) && styles.readOnly]}><Text style={[styles.roleText, user.role === role && styles.roleTextSelected]}>{role}</Text></Pressable>)}
          {user.user_id !== session.userId ? <Pressable accessibilityRole="button" disabled={busy || !online} onPress={() => void toggleActive(user)} style={styles.accessButton}><Text style={styles.accessText}>{user.active ? 'Suspend' : 'Restore'}</Text></Pressable> : null}</View>
      </View>) : <Text style={styles.empty}>No dairy members were returned.</Text>}
    </> : <Text style={styles.help}>User access and roles are managed by the dairy owner.</Text>}
    {!online ? <Text style={styles.offline}>Offline · profile changes and access management need the server.</Text> : null}
    {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
    {message ? <View style={styles.success}><Check color="#287d55" size={15} /><Text style={styles.successText}>{message}</Text></View> : null}
  </View>;
}

function Field({ label, value, onChange, editable, keyboardType }: { label: string; value: string; onChange: (value: string) => void; editable: boolean; keyboardType?: 'default' | 'phone-pad' }) {
  return <View style={styles.field}><Text style={styles.label}>{label}</Text><TextInput accessibilityLabel={label} value={value} onChangeText={onChange} editable={editable} keyboardType={keyboardType} autoCapitalize="none" style={[styles.input, !editable && styles.readOnly]} /></View>;
}

const styles = StyleSheet.create({
  panel: { padding: 15, borderRadius: 13, borderWidth: 1, borderColor: '#e8ecf2', backgroundColor: '#fff' }, heading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }, headingCopy: { flex: 1 }, title: { color: '#202d45', fontSize: 16, fontWeight: '800' }, subtitle: { color: '#8793a6', fontSize: 10, lineHeight: 15, marginTop: 5 }, refresh: { minWidth: 40, minHeight: 40, alignItems: 'center', justifyContent: 'center', borderRadius: 9, backgroundColor: '#eef2ff' },
  sectionHeading: { flexDirection: 'row', alignItems: 'center', gap: 7, marginTop: 16 }, sectionTitle: { color: '#34435b', fontSize: 11, fontWeight: '800' }, field: { marginTop: 10 }, label: { color: '#56647b', fontSize: 9, fontWeight: '700', marginBottom: 5, marginTop: 9 }, input: { minHeight: 42, borderRadius: 8, borderWidth: 1, borderColor: '#dfe4ec', paddingHorizontal: 10, color: '#1b263d', fontSize: 11, backgroundColor: '#fff' }, readOnly: { backgroundColor: '#f4f6f9', color: '#8590a1' }, actionButton: { minHeight: 43, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7, marginTop: 10, borderRadius: 9, backgroundColor: '#365cf5' }, actionText: { color: '#fff', fontSize: 10, fontWeight: '700' },
  help: { color: '#8793a6', fontSize: 9, lineHeight: 14, marginTop: 6 }, roles: { flexDirection: 'row', gap: 6, marginTop: 6 }, rolePill: { minHeight: 36, flex: 1, alignItems: 'center', justifyContent: 'center', borderRadius: 8, backgroundColor: '#f2f4f8' }, roleSelected: { backgroundColor: '#e9eeff' }, roleText: { color: '#708098', fontSize: 8, fontWeight: '800' }, roleTextSelected: { color: '#3b58e7' }, secondaryButton: { minHeight: 42, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, marginTop: 9, borderRadius: 9, backgroundColor: '#eef2ff' }, secondaryText: { color: '#405dec', fontSize: 10, fontWeight: '700' }, disabled: { opacity: .5 },
  memberCard: { paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: '#edf0f5' }, memberTop: { flexDirection: 'row', alignItems: 'center', gap: 8 }, memberNameWrap: { flex: 1 }, memberName: { color: '#354158', fontSize: 10, fontWeight: '700' }, memberPhone: { color: '#8894a6', fontSize: 8, marginTop: 3 }, status: { overflow: 'hidden', borderRadius: 6, paddingHorizontal: 7, paddingVertical: 4, fontSize: 7, fontWeight: '800' }, active: { color: '#32835a', backgroundColor: '#eaf6ef' }, inactive: { color: '#a94f46', backgroundColor: '#fff0ee' }, memberActions: { flexDirection: 'row', gap: 5, marginTop: 8 }, memberRole: { minHeight: 31, flex: 1, alignItems: 'center', justifyContent: 'center', borderRadius: 7, backgroundColor: '#f3f5f9' }, accessButton: { minHeight: 31, justifyContent: 'center', paddingHorizontal: 8, borderRadius: 7, backgroundColor: '#fff2ef' }, accessText: { color: '#a65048', fontSize: 8, fontWeight: '700' }, loading: { minHeight: 90, alignItems: 'center', justifyContent: 'center', gap: 8 }, offline: { color: '#96713c', backgroundColor: '#fff8eb', padding: 9, borderRadius: 8, fontSize: 9, marginTop: 10 }, empty: { color: '#8793a6', fontSize: 9, marginTop: 10 }, error: { color: '#ad4b4b', fontSize: 10, lineHeight: 15, marginTop: 11 }, success: { flexDirection: 'row', alignItems: 'center', gap: 6, padding: 9, borderRadius: 8, backgroundColor: '#f0f8f2', marginTop: 10 }, successText: { flex: 1, color: '#287d55', fontSize: 9, lineHeight: 14 },
});
