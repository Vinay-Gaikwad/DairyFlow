import { useEffect, useState } from 'react';
import { ArrowRight, Check, LoaderCircle, Milk, ShieldCheck } from 'lucide-react';
import {
  getDairyMembership,
  requestPhoneOtp,
  verifyOtpAndMembership,
} from '@dairyflow/auth';
import { useDairySession } from '@dairyflow/shared';
import { supabase, runtimeConfigured } from './supabase.js';
import { Dashboard } from './Dashboard.js';
import { refreshLocalReferenceData } from './mirror-data.js';
import { syncLocalOutbox } from './sync-outbox.js';

const offlineGrantLifetimeMs = 30 * 24 * 60 * 60 * 1000;

export default function App() {
  const session = useDairySession((state) => state.session);
  const setSession = useDairySession((state) => state.setSession);
  const clearSession = useDairySession((state) => state.clearSession);
  const [restoring, setRestoring] = useState(true);
  const [secureStorageAvailable, setSecureStorageAvailable] = useState(false);
  const [localDatabaseReady, setLocalDatabaseReady] = useState(false);
  const [localDatabaseError, setLocalDatabaseError] = useState<string | null>(null);
  const [backgroundSyncError, setBackgroundSyncError] = useState<string | null>(null);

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
    let running = false;
    const synchronize = async () => {
      if (!navigator.onLine || running) return;
      running = true;
      const [referenceResult, outboxResult] = await Promise.allSettled([
        refreshLocalReferenceData(client, session),
        syncLocalOutbox(client),
      ]);
      if (active) {
        if (referenceResult.status === 'rejected') {
          setBackgroundSyncError(referenceResult.reason instanceof Error ? referenceResult.reason.message : 'Unable to refresh local dairy data.');
        } else if (outboxResult.status === 'rejected') {
          setBackgroundSyncError('Pending collections could not sync. They will retry automatically.');
        } else if (outboxResult.value.conflicts > 0) {
          setBackgroundSyncError('Some collections need attention. Review their sync status in Collection records.');
        } else if (outboxResult.value.retrying > 0) {
          setBackgroundSyncError('A connection issue delayed pending collection sync. It will retry automatically.');
        } else {
          setBackgroundSyncError(null);
        }
      }
      running = false;
    };
    void synchronize();
    const timer = window.setInterval(() => void synchronize(), 30_000);
    window.addEventListener('online', synchronize);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener('online', synchronize);
    };
  }, [session?.dairyId, session?.userId]);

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
  const [stage, setStage] = useState<'identify' | 'otp'>('identify');
  const [dairyCode, setDairyCode] = useState('');
  const [phone, setPhone] = useState('+91');
  const [otp, setOtp] = useState('');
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

  async function sendCode(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supabase || !dairy) return;
    setBusy(true);
    setMessage('');
    try {
      await requestPhoneOtp(supabase, phone);
      setStage('otp');
      setMessage(`A verification code was sent to ${phone.trim()}.`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Unable to send a verification code');
    } finally {
      setBusy(false);
    }
  }

  async function verifyCode(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supabase || !dairy) return;
    setBusy(true);
    setMessage('');
    try {
      const membership = await verifyOtpAndMembership(supabase, dairy.dairyId, phone, otp);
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
      setMessage(error instanceof Error ? error.message : 'Unable to verify this code');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="login-page">
      <section className="login-aside">
        <div className="brand-lockup"><span className="brand-mark"><Milk size={21} /></span><span>DairyFlow</span></div>
        <div className="aside-copy">
          <div className="eyebrow"><span className="eyebrow-dot" /> DAIRY OPERATIONS</div>
          <h1>Every collection,<br /><span>in sync.</span></h1>
          <p>A clear view of your dairy, from the first litre to the final settlement.</p>
        </div>
        <div className="aside-foot"><ShieldCheck size={16} /> Tenant-isolated · Secure OTP access</div>
        <div className="aside-orbit orbit-one" /><div className="aside-orbit orbit-two" />
      </section>
      <section className="login-main">
        <div className="login-card">
          <div className="step-indicator"><span className={stage === 'identify' ? 'step active' : 'step done'}>{stage === 'identify' ? '01' : <Check size={13} />}</span><i /><span className={stage === 'otp' ? 'step active' : 'step'}>02</span></div>
          <div className="form-heading">
            <div className="eyebrow">{stage === 'identify' ? 'WELCOME BACK' : 'SECURE SIGN IN'}</div>
            <h2>{stage === 'identify' ? 'Sign in to your dairy' : 'Enter your code'}</h2>
            <p>{stage === 'identify' ? 'Enter your dairy code and registered mobile number.' : `We sent a one-time code to ${phone.trim()}.`}</p>
          </div>

          {!runtimeConfigured ? (
            <div className="setup-notice"><strong>Backend configuration needed</strong><span>Set the Supabase URL, publishable key, and Cloudflare lookup URL in your local .env file, then restart the app.</span></div>
          ) : !secureStorageAvailable ? (
            <div className="setup-notice error"><strong>Secure storage is unavailable</strong><span>Sign-in is disabled until Windows secure storage can protect this device's session.</span></div>
          ) : !localDatabaseReady ? (
            <div className="setup-notice error"><strong>Encrypted local data is unavailable</strong><span>{localDatabaseError ?? 'Sign-in is disabled until the local database can be opened securely.'}</span></div>
          ) : stage === 'identify' ? (
            <form className="login-form" onSubmit={sendCode}>
              <label>Dairy code
                <div className="input-wrap"><input value={dairyCode} onChange={(event) => setDairyCode(event.target.value.toUpperCase())} onBlur={() => void detectDairy()} placeholder="e.g. DAIRY-024" autoComplete="organization" required /><button className="inline-action" type="button" onClick={() => void detectDairy()} aria-label="Check dairy code"><ArrowRight size={17} /></button></div>
              </label>
              <div className={dairy ? 'dairy-detected visible' : 'dairy-detected'} aria-live="polite">
                <span className="detected-check"><Check size={14} /></span><span><small>DAIRY DETECTED</small><strong>{dairy?.dairyName ?? 'Enter a valid dairy code'}</strong></span>
              </div>
              <label>Mobile number
                <input type="tel" inputMode="tel" value={phone} onChange={(event) => setPhone(event.target.value)} placeholder="+91 98765 43210" autoComplete="tel" required />
              </label>
              {message && <p className="form-message error-text" role="alert">{message}</p>}
              <button className="primary-button" type="submit" disabled={busy || !dairy}>{busy ? <><LoaderCircle className="spin" size={17} /> Sending code…</> : <>Continue securely <ArrowRight size={17} /></>}</button>
            </form>
          ) : (
            <form className="login-form" onSubmit={verifyCode}>
              <div className="selected-dairy"><span className="detected-check"><Check size={14} /></span><span><small>CONTINUING TO</small><strong>{dairy?.dairyName}</strong></span></div>
              <label>Verification code
                <input value={otp} onChange={(event) => setOtp(event.target.value.replace(/\D/g, '').slice(0, 8))} inputMode="numeric" autoComplete="one-time-code" placeholder="Enter SMS code" required autoFocus />
              </label>
              {message && <p className="form-message" role="status">{message}</p>}
              <button className="primary-button" type="submit" disabled={busy || otp.length < 6}>{busy ? <><LoaderCircle className="spin" size={17} /> Verifying…</> : <>Verify and sign in <ArrowRight size={17} /></>}</button>
              <button className="text-button" type="button" onClick={() => { setStage('identify'); setOtp(''); setMessage(''); }}>Use another number</button>
            </form>
          )}
          <div className="login-legal">Access is checked against your dairy membership after OTP verification.</div>
        </div>
        <div className="login-footer"><span>DAIRYFLOW · DESKTOP</span><span>Secure access for your team</span></div>
      </section>
    </main>
  );
}
