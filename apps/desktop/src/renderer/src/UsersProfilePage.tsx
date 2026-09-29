import { useCallback, useEffect, useState } from 'react';
import { AlertCircle, Check, LoaderCircle, Plus, Save, ShieldCheck, UserRound } from 'lucide-react';
import { dairyProfileSchema, dairyUserGrantSchema, type DairyUserGrant } from '@dairyflow/validation';
import type { DairySession } from '@dairyflow/shared';
import { supabase } from './supabase.js';

interface DairyUserRow {
  user_id: string; phone: string | null; display_name: string | null;
  role: 'OWNER' | 'MANAGER' | 'OPERATOR'; active: boolean; created_at: string;
}

const emptyGrant: DairyUserGrant = { phone: '', displayName: '', role: 'OPERATOR' };

export function UsersProfilePage({ session, onSessionUpdated }: {
  session: DairySession;
  onSessionUpdated: (session: DairySession) => void;
}) {
  const [displayName, setDisplayName] = useState(session.userName ?? '');
  const [grant, setGrant] = useState<DairyUserGrant>(emptyGrant);
  const [members, setMembers] = useState<readonly DairyUserRow[]>([]);
  const [loading, setLoading] = useState(session.role === 'OWNER');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const isOwner = session.role === 'OWNER';

  const loadUsers = useCallback(async () => {
    if (!isOwner || !supabase || !navigator.onLine) { setLoading(false); return; }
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
  }, [isOwner, session.dairyId]);

  useEffect(() => {
    void loadUsers();
    if (isOwner || !supabase || !navigator.onLine) return;
    void supabase.from('dairy_users').select('display_name').eq('dairy_id', session.dairyId).eq('user_id', session.userId)
      .maybeSingle().then(({ data }) => { if (data?.display_name) setDisplayName(data.display_name); });
  }, [isOwner, loadUsers, session.dairyId, session.userId]);

  const saveProfile = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const parsed = dairyProfileSchema.safeParse({ displayName });
    if (!parsed.success) { setError(parsed.error.issues[0]?.message ?? 'Enter your name.'); return; }
    if (!supabase || !navigator.onLine) { setError('Connect to the dairy backend to update your profile.'); return; }
    setBusy(true); setError(''); setSuccess('');
    try {
      const { data, error: updateError } = await supabase.rpc('update_my_dairy_profile', {
        p_dairy_id: session.dairyId, p_display_name: parsed.data.displayName,
      });
      if (updateError) throw new Error('Your profile could not be updated.');
      const nextSession = { ...session, userName: String(data ?? parsed.data.displayName) };
      await window.dairyFlow.activateContext({ ...nextSession, lastVerifiedAt: new Date().toISOString() });
      onSessionUpdated(nextSession);
      setSuccess('Your name was saved to this dairy profile.');
      if (isOwner) await loadUsers();
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Your profile could not be updated.'); }
    finally { setBusy(false); }
  };

  const addUser = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const parsed = dairyUserGrantSchema.safeParse(grant);
    if (!parsed.success) { setError(parsed.error.issues[0]?.message ?? 'Check the user details.'); return; }
    if (!supabase || !navigator.onLine) { setError('Connect to the dairy backend to manage user access.'); return; }
    setBusy(true); setError(''); setSuccess('');
    try {
      const { error: grantError } = await supabase.rpc('grant_dairy_user_access', {
        p_dairy_id: session.dairyId, p_phone: parsed.data.phone,
        p_display_name: parsed.data.displayName, p_role: parsed.data.role,
      });
      if (grantError) throw new Error(grantError.code === 'P0002'
        ? 'That phone has not completed OTP verification in DairyFlow yet.'
        : 'Access could not be granted. Check that the phone is verified and the role is valid.');
      setSuccess(`Access granted to ${parsed.data.displayName}. They can now sign in with this verified phone.`);
      setGrant(emptyGrant);
      await loadUsers();
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Access could not be granted.'); }
    finally { setBusy(false); }
  };

  const updateRole = async (user: DairyUserRow, role: DairyUserRow['role']) => {
    if (!supabase || !navigator.onLine || role === user.role) return;
    setBusy(true); setError(''); setSuccess('');
    try {
      const { error: updateError } = await supabase.rpc('update_dairy_user_role', { p_dairy_id: session.dairyId, p_user_id: user.user_id, p_role: role });
      if (updateError) throw new Error(updateError.code === '23514' ? 'The dairy must keep at least one active owner.' : 'The user role could not be changed.');
      setSuccess(`Role updated for ${user.display_name ?? user.phone ?? 'the user'}.`);
      await loadUsers();
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'The user role could not be changed.'); }
    finally { setBusy(false); }
  };

  const toggleActive = async (user: DairyUserRow) => {
    if (!supabase || !navigator.onLine || user.user_id === session.userId) return;
    setBusy(true); setError(''); setSuccess('');
    try {
      const { error: updateError } = await supabase.rpc('set_dairy_user_active', { p_dairy_id: session.dairyId, p_user_id: user.user_id, p_active: !user.active });
      if (updateError) throw new Error(updateError.code === '23514' ? 'The dairy must keep at least one active owner.' : 'User access could not be updated.');
      setSuccess(user.active ? 'User access suspended.' : 'User access restored.');
      await loadUsers();
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'User access could not be updated.'); }
    finally { setBusy(false); }
  };

  return <section className="module-page">
    <div className="collection-page-heading"><div><div className="eyebrow">ACCOUNT & ACCESS</div><h1>Users / Profile</h1><p>Update your dairy profile and review access for this tenant.</p></div></div>
    {error && <div className="inline-error" role="alert"><AlertCircle size={15} />{error}</div>}
    {success && <div className="success-banner"><span><Check size={15} /></span>{success}</div>}
    <form className="panel settings-form profile-form" onSubmit={(event) => void saveProfile(event)}>
      <div className="panel-heading"><div><h2><UserRound size={16} /> Your profile</h2><p>Your role is {session.role.toLowerCase()}. Profile names are scoped to this dairy.</p></div></div>
      <div className="settings-grid"><label className="field-label">Display name<input maxLength={120} value={displayName} onChange={(event) => setDisplayName(event.target.value)} required /></label><label className="field-label">Verified user ID<input value={session.userId} readOnly disabled /></label></div>
      <div className="module-dialog-actions"><button className="primary-button" type="submit" disabled={busy || !navigator.onLine}><Save size={15} /> Save profile</button></div>
    </form>
    {isOwner && <>
      <form className="panel settings-form" onSubmit={(event) => void addUser(event)}>
        <div className="panel-heading"><div><h2><ShieldCheck size={16} /> Grant dairy access</h2><p>The user must first verify this phone number with a one-time code in DairyFlow.</p></div></div>
        <div className="settings-grid"><label className="field-label">Verified phone<input type="tel" autoComplete="tel" placeholder="+919876543210" value={grant.phone} onChange={(event) => setGrant((value) => ({ ...value, phone: event.target.value }))} required /></label><label className="field-label">Display name<input maxLength={120} value={grant.displayName} onChange={(event) => setGrant((value) => ({ ...value, displayName: event.target.value }))} required /></label><label className="field-label">Role<select value={grant.role} onChange={(event) => setGrant((value) => ({ ...value, role: event.target.value as DairyUserGrant['role'] }))}><option value="OPERATOR">Operator</option><option value="MANAGER">Manager</option><option value="OWNER">Owner</option></select></label></div>
        <div className="module-dialog-actions"><button className="primary-button" type="submit" disabled={busy || !navigator.onLine}>{busy ? <LoaderCircle className="spin" size={15} /> : <Plus size={15} />} Grant access</button></div>
      </form>
      <section className="panel module-panel">
        <div className="panel-heading"><div><h2>Dairy memberships</h2><p>Role and suspension changes are audited. At least one active owner is always required.</p></div><button className="refresh-button" disabled={loading || !navigator.onLine} onClick={() => void loadUsers()}><LoaderCircle className={loading ? 'spin' : ''} size={14} /> Refresh</button></div>
        {loading ? <div className="collection-loading"><LoaderCircle className="spin" size={18} /> Loading dairy users…</div> : members.length ? <div className="module-table-wrap"><table className="module-table"><thead><tr><th>User</th><th>Verified phone</th><th>Role</th><th>Status</th><th>Access</th></tr></thead><tbody>{members.map((user) => <tr key={user.user_id}><td>{user.display_name || 'Unnamed user'}{user.user_id === session.userId && <small>You</small>}</td><td>{user.phone ?? 'Unavailable'}</td><td><select className="compact-select" value={user.role} disabled={busy || !user.active || !navigator.onLine} onChange={(event) => void updateRole(user, event.target.value as DairyUserRow['role'])}><option value="OWNER">Owner</option><option value="MANAGER">Manager</option><option value="OPERATOR">Operator</option></select></td><td><span className={`status-pill ${user.active ? 'good' : 'bad'}`}>{user.active ? 'Active' : 'Suspended'}</span></td><td><button className="table-action-text" disabled={busy || !navigator.onLine || user.user_id === session.userId} onClick={() => void toggleActive(user)}>{user.active ? 'Suspend' : 'Restore'}</button></td></tr>)}</tbody></table></div> : <div className="empty-state"><strong>No dairy users returned</strong><p>Verified memberships will appear here.</p></div>}
      </section>
    </>}
    {!isOwner && <div className="module-info"><span className="offline-dot" /> User access and roles are managed by the dairy owner.</div>}
  </section>;
}
