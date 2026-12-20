import { useEffect, useState } from 'react';
import { ArrowRight, Check, LoaderCircle, ShieldCheck } from 'lucide-react';
import {
  getDairyMembership,
  signInWithLoginIdPassword,
} from '@dairyflow/auth';
import { useDairySession } from '@dairyflow/shared';
import { supabase, runtimeConfigured } from './supabase.js';
import { Dashboard } from './Dashboard.js';
import { refreshLocalReferenceData } from './mirror-data.js';
import { syncLocalOutbox } from './sync-outbox.js';
import dairyLogo from './assets/dairyflow-logo.png';
import { LanguageToggle } from './localization.js';

const offlineGrantLifetimeMs = 30 * 24 * 60 * 60 * 1000;

export default function App() {
  const session = useDairySession((state) => state.session);
  const setSession = useDairySession((state) => state.setSession);
  const clearSession = useDairySession((state) => state.clearSession);
  const [restoring, setRestoring] = useState(true);
  const [secureStorageAvailable, setSecureStorageAvailable] = useState(false);
  const [localDatabaseReady, setLocalDatabaseReady] = useState(false);
  const [localDatabaseError, setLocalDatabaseError] = useState<string | null>(null);
  const [backgroundSyncErrors, setBackgroundSyncErrors] = useState<{ reference: string | null; collections: string | null }>({ reference: null, collections: null });
  const backgroundSyncError = [backgroundSyncErrors.reference, backgroundSyncErrors.collections].filter(Boolean).join(' ');

  useEffect(() => {
    let mounted = true;
    void window.dairyFlow.getRuntimeInfo().then((info) => {
      if (mounted) {
        setSecureStorageAvailable(info.secureStorageAvailable);
        setLocalDatabaseReady(info.localDatabaseReady);
        setLocalDatabaseError(info.localDatabaseError);
      }
    }).catch(() => undefined);

    void (async () => {
      try {
        const context = await window.dairyFlow.getActiveContext();
        if (!mounted || !context) return;
        const lastVerified = Date.parse(context.lastVerifiedAt ?? '');
        const grantIsFresh = Number.isFinite(lastVerified) && Date.now() - lastVerified <= offlineGrantLifetimeMs;
        if (!grantIsFresh) {
          await window.dairyFlow.deactivateContext();
          await supabase?.auth.signOut();
          return;
        }

        const authResult = await supabase?.auth.getSession().catch(() => null);
        const authSession = authResult?.data.session ?? null;
        if (authSession && authSession.user.id !== context.userId) {
          await supabase?.auth.signOut();
          await window.dairyFlow.deactivateContext();
          return;
        }

        if (authSession && supabase && navigator.onLine) {
          try {
            const role = await getDairyMembership(supabase, context.dairyId, authSession.user.id);
            if (!role) {
              await supabase.auth.signOut();
              await window.dairyFlow.deactivateContext();
              return;
            }
            const verified = { ...context, role, lastVerifiedAt: new Date().toISOString() };
            await window.dairyFlow.activateContext(verified);
            if (mounted) setSession({ dairyId: context.dairyId, dairyName: context.dairyName, dairyCode: context.dairyCode, userId: context.userId, role, userName: context.userName, dairyFooterMessage: context.dairyFooterMessage, dairyTimezone: context.dairyTimezone, billingMode: context.billingMode });
            return;
          } catch {
            // A cached, unexpired grant keeps collection available during a network outage.
          }
        }

        await window.dairyFlow.activateContext(context);
        if (mounted) setSession({ dairyId: context.dairyId, dairyName: context.dairyName, dairyCode: context.dairyCode, userId: context.userId, role: context.role, userName: context.userName, dairyFooterMessage: context.dairyFooterMessage, dairyTimezone: context.dairyTimezone, billingMode: context.billingMode });
      } catch {
        await window.dairyFlow.deactivateContext();
      } finally {
        if (mounted) setRestoring(false);
      }
    })();

    return () => { mounted = false; };
  }, [setSession]);

  useEffect(() => {
    const client = supabase;
    if (!session || !client) return;
    let active = true;
    let referencesRunning = false;
    let outboxRunning = false;
    let ownerProfileCheckReady = false;
    let ownerProfileWasPresent = false;
    const verifyAccount = async () => {
      if (!navigator.onLine) return false;
      const { data: authData, error: authError } = await client.auth.getUser();
      if (authError) {
        if ([401, 403].includes(authError.status ?? 0)) {
          await client.auth.signOut().catch(() => undefined);
          await window.dairyFlow.deactivateContext();
          clearSession();
        }
        return false;
      }
      if (!authData.user || authData.user.id !== session.userId) {
        await client.auth.signOut().catch(() => undefined);
        await window.dairyFlow.deactivateContext();
        clearSession();
        return false;
      }

      const { data: membership, error: membershipError } = await client.from('dairy_users')
        .select('role, active, display_name')
        .eq('dairy_id', session.dairyId)
        .eq('user_id', session.userId)
        .maybeSingle();
      if (membershipError) throw membershipError;
      if (!membership?.active) {
        await client.auth.signOut().catch(() => undefined);
        await window.dairyFlow.deactivateContext();
        clearSession();
        return false;
      }

      if (membership.role === 'OWNER') {
        const { data: profile, error: profileError } = await client.from('dairy_login_profiles')
          .select('user_id')
          .eq('dairy_id', session.dairyId)
          .eq('user_id', session.userId)
          .maybeSingle();
        if (profileError) throw profileError;
        if (!ownerProfileCheckReady) {
          ownerProfileWasPresent = Boolean(profile);
          ownerProfileCheckReady = true;
        } else if (ownerProfileWasPresent && !profile) {
          await client.auth.signOut().catch(() => undefined);
          await window.dairyFlow.deactivateContext();
          clearSession();
          return false;
        }
      }

      if (membership.role !== session.role || (membership.display_name ?? '') !== (session.userName ?? '')) {
        const updatedSession = { ...session, role: membership.role, userName: membership.display_name ?? '' };
        await window.dairyFlow.activateContext({ ...updatedSession, lastVerifiedAt: new Date().toISOString() });
        if (active) setSession(updatedSession);
      }
      return true;
    };
    const refreshReferences = async () => {
      if (!navigator.onLine || referencesRunning) return;
      referencesRunning = true;
      try {
        await refreshLocalReferenceData(client, session);
        if (active) {
          setBackgroundSyncErrors((current) => ({ ...current, reference: null }));
          window.dispatchEvent(new Event('dairyflow:reference-data-refreshed'));
        }
      } catch (reason) {
        if (active) {
          const message = reason instanceof Error ? reason.message : '';
          setBackgroundSyncErrors((current) => ({
            ...current,
            reference: message.startsWith('Error invoking remote method')
              ? 'Dairy data could not be saved on this device. Check your connection; DairyFlow will retry automatically.'
              : message || 'Unable to refresh local dairy data. DairyFlow will retry automatically.',
          }));
        }
      } finally {
        referencesRunning = false;
      }
    };
    const synchronizeOutbox = async () => {
      if (!navigator.onLine || outboxRunning) return;
      outboxRunning = true;
      try {
        const result = await syncLocalOutbox(client);
        if (!active) return;
        if (result.synced > 0) window.dispatchEvent(new Event('dairyflow:data-changed'));
        const collectionsError = result.conflicts > 0
          ? 'Some saved collections need attention. Reconnect to the internet and try again.'
          : result.retrying > 0
            ? 'A connection issue delayed pending collection sync. It will retry automatically.'
            : null;
        setBackgroundSyncErrors((current) => ({ ...current, collections: collectionsError }));
      } catch {
        if (active) setBackgroundSyncErrors((current) => ({ ...current, collections: 'Pending collections could not sync. They will retry automatically.' }));
      } finally {
        outboxRunning = false;
      }
    };
    const synchronize = () => {
      void (async () => {
        try {
          if (!await verifyAccount()) return;
        } catch {
          return;
        }
        await Promise.all([refreshReferences(), synchronizeOutbox()]);
        if (active) window.dispatchEvent(new Event('dairyflow:data-changed'));
      })();
    };
    const dataTables = ['milk_collections', 'settlement_bills', 'payments', 'loans', 'loan_transactions', 'customers', 'rate_charts', 'rate_chart_versions'];
    const realtime = dataTables.reduce((channel, table) => channel.on('postgres_changes', {
      event: '*', schema: 'public', table, filter: `dairy_id=eq.${session.dairyId}`,
    }, () => {
      window.dispatchEvent(new Event('dairyflow:data-changed'));
      if (['customers', 'loans', 'loan_transactions', 'rate_charts', 'rate_chart_versions', 'milk_collections'].includes(table)) synchronize();
    }), client.channel(`dairy-live-${session.dairyId}`));
    void realtime.subscribe();
    void synchronize();
    const outboxTimer = window.setInterval(() => void synchronizeOutbox(), 30_000);
    const referencesTimer = window.setInterval(synchronize, 60_000);
    window.addEventListener('online', synchronize);
    return () => {
      active = false;
      window.clearInterval(outboxTimer);
      window.clearInterval(referencesTimer);
      window.removeEventListener('online', synchronize);
      void client.removeChannel(realtime);
    };
  }, [session?.dairyId, session?.userId, session?.role, session?.userName, clearSession, setSession]);

  const handleSignOut = async () => {
    await supabase?.auth.signOut().catch(() => undefined);
    await window.dairyFlow.deactivateContext();
    clearSession();
  };

  if (restoring) return <div className="center-state"><LoaderCircle className="spin" size={22} /> Restoring secure session…</div>;
  if (session) return <Dashboard session={session} onSessionUpdated={setSession} onSignOut={handleSignOut} backgroundSyncError={backgroundSyncError} />;
  return <LoginScreen secureStorageAvailable={secureStorageAvailable} localDatabaseReady={localDatabaseReady} localDatabaseError={localDatabaseError} />;
}

function LoginScreen({ secureStorageAvailable, localDatabaseReady, localDatabaseError }: { secureStorageAvailable: boolean; localDatabaseReady: boolean; localDatabaseError: string | null }) {
  const setSession = useDairySession((state) => state.setSession);
  const [dairyCode, setDairyCode] = useState('');
  const [loginId, setLoginId] = useState('');
  const [password, setPassword] = useState('');
  const [dairy, setDairy] = useState<{ dairyId: string; dairyName: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  async function detectDairy() {
    if (!runtimeConfigured || !import.meta.env.VITE_CLOUDFLARE_API_BASE_URL) return;
    const code = dairyCode.trim().toUpperCase();
    if (!/^[A-Z0-9-]{3,24}$/.test(code)) {
      setDairy(null);
      return;
    }
    setBusy(true);
    setMessage('');
    try {
      setDairy(await window.dairyFlow.resolveDairyCode(code));
    } catch (error) {
      setDairy(null);
      setMessage(error instanceof Error ? error.message : 'Unable to verify this dairy code');
    } finally {
      setBusy(false);
    }
  }

  async function signIn(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supabase || !dairy) return;
    setBusy(true);
    setMessage('');
    try {
      const membership = await signInWithLoginIdPassword(supabase, dairy.dairyId, loginId, password);
      const { data: dairySettings } = await supabase.from('dairies').select('timezone, footer_message, billing_mode').eq('id', dairy.dairyId).maybeSingle();
      const nextSession = {
        ...membership, dairyId: dairy.dairyId, dairyName: dairy.dairyName, dairyCode: dairyCode.trim().toUpperCase(),
        userName: membership.userName ?? undefined,
        dairyTimezone: dairySettings?.timezone ?? 'Asia/Kolkata',
        dairyFooterMessage: dairySettings?.footer_message ?? undefined,
        billingMode: dairySettings?.billing_mode === 'CUSTOM' ? 'CUSTOM' as const : 'TEN_DAY' as const,
      };
      await window.dairyFlow.activateContext({ ...nextSession, lastVerifiedAt: new Date().toISOString() });
      setSession(nextSession);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Unable to sign in');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="login-page">
      <section className="login-aside">
        <div className="brand-lockup"><span className="brand-mark"><img src={dairyLogo} alt="" /></span><span>DairyFlow</span></div>
        <div className="aside-copy">
          <div className="eyebrow"><span className="eyebrow-dot" /> DAIRY OPERATIONS</div>
          <h1>Every collection,<br /><span>in sync.</span></h1>
          <p>A clear view of your dairy, from the first litre to the final settlement.</p>
        </div>
        <div className="aside-foot"><ShieldCheck size={16} /> Secure sign in · Membership checked</div>
        <div className="aside-orbit orbit-one" /><div className="aside-orbit orbit-two" />
      </section>
      <section className="login-main">
        <div className="login-card">
          <div className="login-language-row"><LanguageToggle /></div>
          <div className="step-indicator"><span className="step active">01</span></div>
          <div className="form-heading">
            <div className="eyebrow">WELCOME BACK</div>
            <h2>Sign in to your dairy</h2>
            <p>Use your dairy code and registered mobile number as the password.</p>
          </div>

          {!runtimeConfigured ? (
            <div className="setup-notice"><strong>Backend configuration needed</strong><span>Set the Supabase URL, publishable key, and Cloudflare lookup URL in your local .env file, then restart the app.</span></div>
          ) : !secureStorageAvailable ? (
            <div className="setup-notice error"><strong>Secure storage is unavailable</strong><span>Sign-in is disabled until Windows secure storage can protect this device's session.</span></div>
          ) : !localDatabaseReady ? (
            <div className="setup-notice error"><strong>Encrypted local data is unavailable</strong><span>{localDatabaseError ?? 'Sign-in is disabled until the local database can be opened securely.'}</span></div>
          ) : (
            <form className="login-form" onSubmit={signIn}>
              <label>Dairy code
                <div className="input-wrap"><input value={dairyCode} onChange={(event) => setDairyCode(event.target.value.toUpperCase())} onBlur={() => void detectDairy()} placeholder="e.g. DAIRY-024" autoComplete="organization" required /><button className="inline-action" type="button" onClick={() => void detectDairy()} aria-label="Check dairy code"><ArrowRight size={17} /></button></div>
              </label>
              <div className={dairy ? 'dairy-detected visible' : 'dairy-detected'} aria-live="polite">
                <span className="detected-check"><Check size={14} /></span><span><small>DAIRY DETECTED</small><strong>{dairy?.dairyName ?? 'Enter a valid dairy code'}</strong></span>
              </div>
              <label>Login ID
                <input value={loginId} onChange={(event) => setLoginId(event.target.value)} placeholder="Your user ID or mobile number" autoComplete="username" required />
              </label>
              <label>Password
                <input type="password" value={password} onChange={(event) => setPassword(event.target.value)} placeholder="Enter your password" autoComplete="current-password" required />
              </label>
              {message && <p className="form-message error-text" role="alert">{message}</p>}
              <button className="primary-button" type="submit" disabled={busy || !dairy || !loginId || !password}>{busy ? <><LoaderCircle className="spin" size={17} /> Signing in…</> : <>Sign in <ArrowRight size={17} /></>}</button>
            </form>
          )}
          <div className="login-legal">Access is checked against your dairy membership after sign in.</div>
        </div>
        <div className="login-footer"><span>DAIRYFLOW · DESKTOP</span><span>Secure access for your team</span></div>
      </section>
    </main>
  );
}
