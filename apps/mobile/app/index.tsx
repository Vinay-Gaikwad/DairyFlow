import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, AppState, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, Check, LogOut, Milk, RefreshCw, ShieldCheck, Users } from 'lucide-react-native';
import * as SecureStore from 'expo-secure-store';
import * as Network from 'expo-network';
import { getDairyMembership, requestPhoneOtp, resolveDairyCode, verifyOtpAndMembership } from '@dairyflow/auth';
import type { LocalCustomerSearchResult, SavedLocalCollection } from '@dairyflow/database/local-store';
import { useDairySession } from '@dairyflow/shared';
import { dairyLocalDate, dairyLocalTime, formatInr } from '@dairyflow/utils';
import { collectionDraftStorageSchema, localCollectionInputSchema } from '@dairyflow/validation';
import type { DairySession } from '@dairyflow/shared';
import { deactivateMobileStore, getMobileDeviceId, getMobileStore, activateMobileStore } from '../src/mobile-store';
import { refreshMobileReferenceData, syncMobileOutbox } from '../src/mobile-sync';
import { supabase, runtimeConfigured } from '../src/supabase';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { MobileSettlements } from '../src/MobileSettlements';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import { renderDailyReceiptHtml, type DailyReceiptModel } from '@dairyflow/printing';
import { MobileSyncStatus } from '../src/MobileSyncStatus';
import { MobileCustomers } from '../src/MobileCustomers';
import { MobileLoans } from '../src/MobileLoans';
import { MobileRateCharts } from '../src/MobileRateCharts';

const contextKey = 'dairyflow.active-context';

export default function IndexScreen() {
  const insets = useSafeAreaInsets();
  const session = useDairySession((state) => state.session);
  const setSession = useDairySession((state) => state.setSession);
  const clearSession = useDairySession((state) => state.clearSession);
  const [restoring, setRestoring] = useState(true);
  const [backgroundSyncError, setBackgroundSyncError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const stored = await SecureStore.getItemAsync(contextKey);
        if (!active || !stored) return;
        const context = JSON.parse(stored) as DairySession & { lastVerifiedAt?: string };
        const lastVerifiedAt = Date.parse(context.lastVerifiedAt ?? '');
        if (!Number.isFinite(lastVerifiedAt) || Date.now() - lastVerifiedAt > 30 * 24 * 60 * 60 * 1000) {
          await SecureStore.deleteItemAsync(contextKey);
          await supabase?.auth.signOut();
          return;
        }
        let restored = false;
        if (supabase) {
          const network = await Network.getNetworkStateAsync().catch(() => null);
          if (network?.isConnected) {
            let authSession: Awaited<ReturnType<typeof supabase.auth.getSession>>['data']['session'] = null;
            try {
              const { data } = await supabase.auth.getSession();
              authSession = data.session;
            } catch { /* Use the cached grant when the auth server is unreachable. */ }
            if (authSession && authSession.user.id !== context.userId) {
              await supabase.auth.signOut();
              await SecureStore.deleteItemAsync(contextKey);
              return;
            }
            if (authSession) {
              let role: Awaited<ReturnType<typeof getDairyMembership>> | null = null;
              let membershipChecked = false;
              try {
                role = await getDairyMembership(supabase, context.dairyId, authSession.user.id);
                membershipChecked = true;
              } catch { /* Network errors leave the cached grant available. */ }
              if (membershipChecked && !role) {
                await supabase.auth.signOut();
                await SecureStore.deleteItemAsync(contextKey);
                return;
              }
              if (role) {
                const verified = { ...context, role, lastVerifiedAt: new Date().toISOString() };
                await SecureStore.setItemAsync(contextKey, JSON.stringify(verified));
                await activateMobileStore(verified);
                if (active) setSession(verified);
                restored = true;
              }
            }
          }
        }
        if (!restored && active) {
          await activateMobileStore(context);
          setSession(context);
        }
      } catch {
        await SecureStore.deleteItemAsync(contextKey).catch(() => undefined);
      } finally { if (active) setRestoring(false); }
    })();
    return () => { active = false; };
  }, [setSession]);

  useEffect(() => {
    const client = supabase;
    if (!session || !client) return;
    let active = true;
    let running = false;
    const synchronize = async () => {
      if (running) return;
      const network = await Network.getNetworkStateAsync().catch(() => null);
      if (!network?.isConnected || network.isInternetReachable === false) return;
      running = true;
      const outcomes = await Promise.allSettled([
        refreshMobileReferenceData(client, session),
        syncMobileOutbox(client),
      ]);
      if (active) {
        const refreshFailure = outcomes[0]?.status === 'rejected' ? outcomes[0].reason : null;
        const syncOutcome = outcomes[1];
        if (refreshFailure) setBackgroundSyncError(refreshFailure instanceof Error ? refreshFailure.message : 'Unable to refresh local dairy data.');
        else if (syncOutcome?.status === 'rejected') setBackgroundSyncError('Pending collections could not sync. They will retry automatically.');
        else if (syncOutcome?.status === 'fulfilled' && syncOutcome.value.conflicts > 0) setBackgroundSyncError('Some collections need attention. Review their sync status in Records.');
        else if (syncOutcome?.status === 'fulfilled' && syncOutcome.value.retrying > 0) setBackgroundSyncError('A connection issue delayed sync. Pending collections will retry automatically.');
        else setBackgroundSyncError(null);
      }
      running = false;
    };
    void synchronize();
    const timer = setInterval(() => void synchronize(), 30_000);
    const appState = AppState.addEventListener('change', (state) => { if (state === 'active') void synchronize(); });
    return () => { active = false; clearInterval(timer); appState.remove(); };
  }, [session?.dairyId, session?.userId]);

  const signOut = async () => {
    await supabase?.auth.signOut();
    await SecureStore.deleteItemAsync(contextKey);
    deactivateMobileStore();
    clearSession();
  };

  if (restoring) return <View style={[styles.center, { paddingTop: insets.top }]}><ActivityIndicator color="#365cf5" /><Text style={styles.muted}>Restoring secure session…</Text></View>;
  return session ? <Dashboard session={session} onSignOut={signOut} backgroundSyncError={backgroundSyncError} /> : <Login onSession={setSession} />;
}

function Login({ onSession }: { onSession: (session: DairySession) => void }) {
  const insets = useSafeAreaInsets();
  const [stage, setStage] = useState<'identify' | 'otp'>('identify');
  const [dairyCode, setDairyCode] = useState('');
  const [phone, setPhone] = useState('+91');
  const [otp, setOtp] = useState('');
  const [dairy, setDairy] = useState<{ dairyId: string; dairyName: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  const detectDairy = async () => {
    const baseUrl = process.env.EXPO_PUBLIC_CLOUDFLARE_API_BASE_URL;
    if (!baseUrl) return;
    const code = dairyCode.trim().toUpperCase();
    if (!/^[A-Z0-9-]{3,24}$/.test(code)) { setDairy(null); return; }
    setBusy(true); setMessage('');
    try { setDairy(await resolveDairyCode(baseUrl, code)); }
    catch (error) { setDairy(null); setMessage(error instanceof Error ? error.message : 'Unable to verify this dairy code'); }
    finally { setBusy(false); }
  };

  const sendOtp = async () => {
    if (!supabase || !dairy) return;
    setBusy(true); setMessage('');
    try { await requestPhoneOtp(supabase, phone); setStage('otp'); setMessage(`Code sent to ${phone.trim()}.`); }
    catch (error) { setMessage(error instanceof Error ? error.message : 'Unable to send a verification code'); }
    finally { setBusy(false); }
  };

  const verifyOtp = async () => {
    if (!supabase || !dairy) return;
    setBusy(true); setMessage('');
    try {
      const membership = await verifyOtpAndMembership(supabase, dairy.dairyId, phone, otp);
      const next = { ...membership, dairyId: dairy.dairyId, dairyName: dairy.dairyName, dairyCode: dairyCode.trim().toUpperCase() };
      await activateMobileStore(next);
      await SecureStore.setItemAsync(contextKey, JSON.stringify({ ...next, lastVerifiedAt: new Date().toISOString() }));
      onSession(next);
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Unable to verify this code'); }
    finally { setBusy(false); }
  };

  return (
    <KeyboardAvoidingView style={styles.loginRoot} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={[styles.loginScroll, { paddingTop: insets.top + 22, paddingBottom: insets.bottom + 26 }]} keyboardShouldPersistTaps="handled">
        <View style={styles.mobileBrand}><View style={styles.mobileBrandMark}><Milk color="#fff" size={21} /></View><Text style={styles.mobileBrandName}>DairyFlow</Text></View>
        <View style={styles.mobileHero}><Text style={styles.mobileEyebrow}>DAIRY OPERATIONS</Text><Text style={styles.mobileTitle}>{stage === 'identify' ? 'Your dairy,\nall in sync.' : 'One more step.'}</Text><Text style={styles.mobileDescription}>{stage === 'identify' ? 'Sign in to keep collections and settlements moving.' : `Enter the secure code sent to ${phone.trim()}.`}</Text></View>
        <View style={styles.mobileCard}>
          <View style={styles.mobileCardHeading}><ShieldCheck color="#4564f1" size={17} /><Text style={styles.mobileCardTitle}>{stage === 'identify' ? 'Secure sign in' : 'Verify your number'}</Text></View>
          {!runtimeConfigured ? <View style={styles.setupNotice}><Text style={styles.setupTitle}>Backend configuration needed</Text><Text style={styles.setupText}>Configure Supabase and the Cloudflare lookup URL, then restart the app.</Text></View> : stage === 'identify' ? <>
            <Text style={styles.inputLabel}>Dairy code</Text><View style={styles.codeRow}><TextInput style={[styles.input, styles.codeInput]} autoCapitalize="characters" autoCorrect={false} value={dairyCode} onChangeText={(value) => setDairyCode(value.toUpperCase())} onBlur={() => void detectDairy()} placeholder="e.g. DAIRY-024" placeholderTextColor="#aab3c1" /><Pressable style={styles.codeButton} accessibilityLabel="Check dairy code" onPress={() => void detectDairy()}><ArrowRight color="#596985" size={19} /></Pressable></View>
            <View style={[styles.dairyNotice, dairy && styles.dairyNoticeFound]}><View style={styles.checkBox}><Check color={dairy ? '#279761' : '#9ba5b5'} size={14} /></View><View><Text style={styles.smallLabel}>DAIRY DETECTED</Text><Text style={styles.dairyName}>{dairy?.dairyName ?? 'Enter a valid dairy code'}</Text></View></View>
            <Text style={styles.inputLabel}>Mobile number</Text><TextInput style={styles.input} value={phone} onChangeText={setPhone} keyboardType="phone-pad" autoComplete="tel" placeholder="+91 98765 43210" placeholderTextColor="#aab3c1" />
            <Pressable style={[styles.primaryButton, (!dairy || busy) && styles.buttonDisabled]} disabled={!dairy || busy} onPress={() => void sendOtp()}><Text style={styles.primaryButtonText}>{busy ? 'Sending code…' : 'Continue securely'}</Text>{busy ? <ActivityIndicator color="#fff" /> : <ArrowRight color="#fff" size={18} />}</Pressable>
          </> : <>
            <View style={[styles.dairyNotice, styles.dairyNoticeFound]}><View style={styles.checkBox}><Check color="#279761" size={14} /></View><View><Text style={styles.smallLabel}>CONTINUING TO</Text><Text style={styles.dairyName}>{dairy?.dairyName}</Text></View></View>
            <Text style={styles.inputLabel}>Verification code</Text><TextInput style={styles.input} value={otp} onChangeText={(value) => setOtp(value.replace(/\D/g, '').slice(0, 8))} keyboardType="number-pad" autoComplete="one-time-code" placeholder="Enter SMS code" placeholderTextColor="#aab3c1" />
            <Pressable style={[styles.primaryButton, (otp.length < 6 || busy) && styles.buttonDisabled]} disabled={otp.length < 6 || busy} onPress={() => void verifyOtp()}><Text style={styles.primaryButtonText}>{busy ? 'Verifying…' : 'Verify and sign in'}</Text>{busy ? <ActivityIndicator color="#fff" /> : <ArrowRight color="#fff" size={18} />}</Pressable>
            <Pressable onPress={() => { setStage('identify'); setOtp(''); setMessage(''); }}><Text style={styles.backButton}>Use another number</Text></Pressable>
          </>}
          {message ? <Text style={styles.message}>{message}</Text> : null}
          <Text style={styles.loginFootnote}>Your dairy membership is checked after OTP verification.</Text>
        </View>
        <Text style={styles.versionLabel}>DAIRYFLOW · ANDROID</Text>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function Dashboard({ session, onSignOut, backgroundSyncError }: { session: DairySession; onSignOut: () => Promise<void>; backgroundSyncError: string | null }) {
  const [page, setPage] = useState<'Dashboard' | 'Collection' | 'Records' | 'Customers' | 'Rate charts' | 'Payments / 10-Day Bills' | 'Loans' | 'Sync status'>('Dashboard');
  const queryClient = useQueryClient();
  const date = dairyLocalDate();
  const query = useQuery({
    queryKey: ['dashboard', session.dairyId, date],
    queryFn: () => getMobileStore().getDashboardMetrics(date),
  });
  useEffect(() => {
    try {
      const previous = getMobileStore().getNavigationPage();
      if (previous === 'Dashboard' || previous === 'Collection' || previous === 'Records' || previous === 'Customers' || previous === 'Rate charts' || previous === 'Payments / 10-Day Bills' || previous === 'Loans' || previous === 'Sync status') setPage(previous);
    } catch { /* Session activation owns any local database errors. */ }
  }, [session.dairyId, session.userId]);
  const navigate = (next: 'Dashboard' | 'Collection' | 'Records' | 'Customers' | 'Rate charts' | 'Payments / 10-Day Bills' | 'Loans' | 'Sync status') => {
    setPage(next);
    try { getMobileStore().saveNavigationPage(next); } catch { /* Current screen still remains available. */ }
  };
  return (
    <ScrollView style={styles.dashboardRoot} contentContainerStyle={styles.dashboardContent}>
      <View style={styles.dashboardTop}><View><Text style={styles.dashboardEyebrow}>DAIRYFLOW · OVERVIEW</Text><Text style={styles.dashboardTitle}>Good day.</Text></View><Pressable onPress={() => void onSignOut()} accessibilityLabel="Sign out" style={styles.signOutButton}><LogOut color="#758198" size={18} /></Pressable></View>
      <Text style={styles.dairyWelcome}>{session.dairyName}</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.mobileNavScroll} contentContainerStyle={styles.mobileNav}>
        {(['Dashboard', 'Collection', 'Records', 'Customers', 'Rate charts', 'Payments / 10-Day Bills', 'Loans', 'Sync status'] as const).map((item) => <Pressable key={item} onPress={() => navigate(item)} style={[styles.mobileNavItem, page === item && styles.mobileNavItemActive]}><Text style={[styles.mobileNavText, page === item && styles.mobileNavTextActive]}>{item === 'Collection' ? 'Collect' : item === 'Payments / 10-Day Bills' ? 'Bills' : item === 'Rate charts' ? 'Rates' : item === 'Sync status' ? 'Sync' : item}</Text></Pressable>)}
      </ScrollView>
      {backgroundSyncError ? <Text style={styles.mobileSyncError}>Sync issue: {backgroundSyncError}</Text> : null}
      {page === 'Dashboard' ? <>
        <Metric label="Today's collection" value={query.isLoading ? '—' : `${query.data?.totalLiters ?? '0'} L`} caption={`${query.data?.collectionCount ?? 0} recorded entries`} icon={<Milk color="#4c68ee" size={18} />} />
        <Metric label="Net payable" value={query.isLoading ? '—' : formatInr(query.data?.totalPayable ?? '0.00')} caption="Across today’s collections" icon={<RefreshCw color="#2fa36b" size={17} />} />
        <Metric label="Active customers" value={query.isLoading ? '—' : String(query.data?.activeCustomers ?? 0)} caption={`${query.data?.totalCustomers ?? 0} total customers`} icon={<Users color="#845cd8" size={18} />} />
        <View style={styles.connectionMobile}><View style={styles.onlineDot} /><Text style={styles.connectionText}>Totals come from this phone’s encrypted local cache.</Text></View>
        {query.isError ? <Text style={styles.message}>Unable to read the local dashboard. Reopen the app and try again.</Text> : null}
        <Pressable onPress={() => void queryClient.invalidateQueries({ queryKey: ['dashboard', session.dairyId, date] })} style={styles.refreshMobile}><RefreshCw color="#425ff0" size={16} /><Text style={styles.refreshText}>Refresh dashboard</Text></Pressable>
      </> : page === 'Collection' ? <MobileCollection session={session} onSaved={() => void queryClient.invalidateQueries({ queryKey: ['dashboard', session.dairyId, date] })} />
        : page === 'Records' ? <MobileRecords />
          : page === 'Customers' ? <MobileCustomers session={session} />
            : page === 'Rate charts' ? <MobileRateCharts session={session} />
              : page === 'Payments / 10-Day Bills' ? <MobileSettlements session={session} />
                : page === 'Loans' ? <MobileLoans session={session} /> : <MobileSyncStatus session={session} />}
    </ScrollView>
  );
}

type CollectionForm = ReturnType<typeof collectionDraftStorageSchema.parse>;

function emptyCollectionForm(): CollectionForm {
  const hour = Number(dairyLocalTime().slice(0, 2));
  return {
    customerId: null, customerSearch: '', collectionDate: dairyLocalDate(), collectionTime: dairyLocalTime(),
    shift: hour < 12 ? 'MORNING' : 'EVENING', milkType: 'COW', quantityLiters: '', fat: '', snf: '', clr: '',
    bonus: '0.00', reduction: '0.00', loanRecoveryOverride: '', otherAdjustment: '0.00',
  };
}

function MobileCollection({ session, onSaved }: { session: DairySession; onSaved: () => void }) {
  const [form, setForm] = useState<CollectionForm>(() => emptyCollectionForm());
  const [deviceId, setDeviceId] = useState('');
  const [customers, setCustomers] = useState<readonly LocalCustomerSearchResult[]>([]);
  const [selected, setSelected] = useState<LocalCustomerSearchResult | null>(null);
  const [quote, setQuote] = useState<ReturnType<ReturnType<typeof getMobileStore>['quoteCollection']> | null>(null);
  const [receipt, setReceipt] = useState<SavedLocalCollection | null>(null);
  const [receiptAction, setReceiptAction] = useState<'print' | 'share' | null>(null);
  const [receiptActionError, setReceiptActionError] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const input = useMemo(() => {
    if (!deviceId || !form.customerId) return null;
    const { loanRecoveryOverride, ...fields } = form;
    const parsed = localCollectionInputSchema.safeParse({
      customerId: fields.customerId, collectionDate: fields.collectionDate, collectionTime: fields.collectionTime,
      shift: fields.shift, milkType: fields.milkType, quantityLiters: fields.quantityLiters, fat: fields.fat,
      snf: fields.snf.trim() || null, clr: fields.clr.trim() || null, bonus: fields.bonus,
      reduction: fields.reduction, otherAdjustment: fields.otherAdjustment, loanRecovery: '0.00',
      draftId: session.userId, dairyId: session.dairyId, deviceId, userId: session.userId, role: session.role,
      ...(loanRecoveryOverride.trim() ? { loanRecoveryOverride: loanRecoveryOverride.trim() } : {}),
    });
    return parsed.success ? parsed.data : null;
  }, [deviceId, form, session]);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const [nextDeviceId, draft, rows] = await Promise.all([
          getMobileDeviceId(), Promise.resolve().then(() => getMobileStore().getDraft(session.userId)),
          Promise.resolve().then(() => getMobileStore().listCustomers()),
        ]);
        if (!active) return;
        setDeviceId(nextDeviceId);
        setCustomers(rows);
        const parsed = collectionDraftStorageSchema.safeParse(draft);
        if (parsed.success) {
          setForm(parsed.data);
          if (parsed.data.customerId) setSelected(rows.find((row) => row.id === parsed.data.customerId) ?? null);
        }
      } catch { if (active) setError('Unable to open encrypted collection data.'); }
    })();
    return () => { active = false; };
  }, [session.userId]);

  useEffect(() => {
    if (!form.customerId) {
      const term = form.customerSearch.trim();
      if (!term) { setCustomers([]); return; }
      const timer = setTimeout(() => { try { setCustomers(getMobileStore().searchCustomers(term)); } catch { setCustomers([]); } }, 150);
      return () => clearTimeout(timer);
    }
  }, [form.customerId, form.customerSearch]);

  useEffect(() => {
    const timer = setTimeout(() => { try { getMobileStore().saveDraft(session.userId, form); } catch { /* Keep current input visible if local draft storage fails. */ } }, 300);
    return () => clearTimeout(timer);
  }, [form, session.userId]);

  useEffect(() => {
    setQuote(null);
    if (!input || !form.quantityLiters || !form.fat) return;
    const timer = setTimeout(() => {
      try { setQuote(getMobileStore().quoteCollection(input)); }
      catch (reason) { setError(reason instanceof Error ? reason.message : 'Unable to calculate this collection.'); }
    }, 150);
    return () => clearTimeout(timer);
  }, [input, form.quantityLiters, form.fat, form.snf, form.clr, form.collectionDate, form.collectionTime, form.shift, form.milkType, form.bonus, form.reduction, form.otherAdjustment, form.loanRecoveryOverride]);

  const update = <K extends keyof CollectionForm>(key: K, value: CollectionForm[K]) => {
    setForm((current) => ({ ...current, [key]: value }));
    setError('');
  };
  const save = () => {
    if (!input || !quote) { setError('Select a customer and enter valid quantity and FAT values.'); return; }
    setBusy(true);
    try {
      const result = getMobileStore().saveCollection(input);
      setReceipt(result);
      setForm(emptyCollectionForm());
      setSelected(null);
      setCustomers([]);
      onSaved();
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'The collection could not be saved on this phone.'); }
    finally { setBusy(false); }
  };

  const receiptModel = (saved: SavedLocalCollection): DailyReceiptModel => ({
    dairyName: session.dairyName, dairyCode: session.dairyCode,
    date: saved.collectionDate, time: saved.collectionTime, receiptNumber: saved.receiptNumber,
    customerCode: saved.customerCode, customerName: saved.customerName,
    shift: saved.shift === 'MORNING' ? 'Morning' : 'Evening',
    milkType: saved.milkType === 'COW' ? 'Cow' : 'Buffalo',
    quantityLiters: saved.quantityLiters, fat: saved.fat, snf: saved.snf, clr: saved.clr,
    rate: saved.rate, grossAmount: saved.grossAmount, reduction: saved.reduction,
    loanRecovery: saved.loanRecovery, bonus: saved.bonus, netAmount: saved.netAmount,
    footerMessage: session.dairyFooterMessage || 'Thank you for your continued support.',
  });

  const printReceipt = async () => {
    if (!receipt) return;
    setReceiptAction('print'); setReceiptActionError('');
    try {
      await Print.printAsync({ html: renderDailyReceiptHtml(receiptModel(receipt)) });
    } catch { setReceiptActionError('The 2×2 receipt could not be opened in the Android print dialog.'); }
    finally { setReceiptAction(null); }
  };

  const shareReceiptPdf = async () => {
    if (!receipt) return;
    setReceiptAction('share'); setReceiptActionError('');
    try {
      if (!(await Sharing.isAvailableAsync())) throw new Error('Sharing unavailable');
      const { uri } = await Print.printToFileAsync({ html: renderDailyReceiptHtml(receiptModel(receipt)) });
      await Sharing.shareAsync(uri, { mimeType: 'application/pdf', dialogTitle: `Milk receipt ${receipt.receiptNumber}` });
    } catch { setReceiptActionError('The receipt PDF could not be created or shared on this device.'); }
    finally { setReceiptAction(null); }
  };

  if (receipt) return <View style={styles.mobileReceipt}><View style={styles.receiptMark}><Check color="#258859" size={19} /></View><Text style={styles.mobileSectionTitle}>Collection saved</Text><Text style={styles.mobileMuted}>Saved on this phone; sync will retry when a connection is available.</Text><View style={styles.receiptLine}><Text>Receipt number</Text><Text>{receipt.receiptNumber.slice(-12)}</Text></View><View style={styles.receiptLine}><Text>Customer</Text><Text>{receipt.customerName}</Text></View><View style={styles.receiptLine}><Text>Net payable</Text><Text style={styles.receiptTotal}>{formatInr(receipt.netAmount)}</Text></View>{receiptActionError ? <Text accessibilityRole="alert" style={styles.message}>{receiptActionError}</Text> : null}<View style={styles.receiptActions}><Pressable disabled={receiptAction !== null} style={[styles.receiptAction, receiptAction !== null && styles.buttonDisabled]} onPress={() => void printReceipt()}><Text style={styles.receiptActionText}>{receiptAction === 'print' ? 'Preparing…' : 'Print 2×2'}</Text></Pressable><Pressable disabled={receiptAction !== null} style={[styles.receiptAction, receiptAction !== null && styles.buttonDisabled]} onPress={() => void shareReceiptPdf()}><Text style={styles.receiptActionText}>{receiptAction === 'share' ? 'Preparing…' : 'Share PDF'}</Text></Pressable></View><Pressable disabled={receiptAction !== null} style={styles.primaryButton} onPress={() => { setReceipt(null); setReceiptActionError(''); }}><Text style={styles.primaryButtonText}>Close and enter next</Text><ArrowRight color="#fff" size={17} /></Pressable></View>;

  return <View style={styles.mobileModule}>
    <View style={styles.mobileModuleHeading}><Text style={styles.mobileSectionTitle}>Daily collection</Text><Text style={styles.mobileMuted}>Enter and save locally, even when offline.</Text></View>
    <Text style={styles.inputLabel}>Customer search</Text><TextInput style={styles.input} value={form.customerSearch} onChangeText={(value) => { setSelected(null); update('customerId', null); update('customerSearch', value); }} placeholder="Code, name or mobile" placeholderTextColor="#aab3c1" />
    {!selected && form.customerSearch.trim().length > 0 && customers.slice(0, 8).map((customer) => <Pressable key={customer.id} style={styles.customerResult} onPress={() => { setSelected(customer); setForm((current) => ({ ...current, customerId: customer.id, customerSearch: `${customer.customer_code} · ${customer.name}`, milkType: customer.milk_type })); }}><Text style={styles.customerResultCode}>{customer.customer_code}</Text><Text style={styles.customerResultName}>{customer.name}</Text><Text style={styles.customerResultType}>{customer.milk_type}</Text></Pressable>)}
    {selected ? <Text style={styles.selectedCustomer}>{selected.customer_code} · {selected.name} · {selected.milk_type}</Text> : null}
    <View style={styles.mobileFormRow}><MobileField label="Date" value={form.collectionDate} onChangeText={(value) => update('collectionDate', value)} /><MobileField label="Time" value={form.collectionTime} onChangeText={(value) => update('collectionTime', value)} /></View>
    <View style={styles.mobileFormRow}><MobileField label="Quantity (L)" value={form.quantityLiters} onChangeText={(value) => update('quantityLiters', value)} keyboardType="decimal-pad" /><MobileField label="FAT" value={form.fat} onChangeText={(value) => update('fat', value)} keyboardType="decimal-pad" /></View>
    <View style={styles.mobileFormRow}><MobileField label="SNF (optional)" value={form.snf} onChangeText={(value) => update('snf', value)} keyboardType="decimal-pad" /><MobileField label="CLR (optional)" value={form.clr} onChangeText={(value) => update('clr', value)} keyboardType="decimal-pad" /></View>
    <View style={styles.mobileFormRow}><MobileField label="Bonus" value={form.bonus} onChangeText={(value) => update('bonus', value)} keyboardType="decimal-pad" /><MobileField label="Reduction" value={form.reduction} onChangeText={(value) => update('reduction', value)} keyboardType="decimal-pad" /></View>
    <MobileField label="Other adjustment" value={form.otherAdjustment} onChangeText={(value) => update('otherAdjustment', value)} keyboardType="decimal-pad" />
    <View style={styles.mobileFormRow}><Text style={styles.inputLabel}>Shift</Text><View style={styles.segmentRow}>{(['MORNING', 'EVENING'] as const).map((shift) => <Pressable key={shift} onPress={() => update('shift', shift)} style={[styles.segment, form.shift === shift && styles.segmentActive]}><Text style={[styles.segmentText, form.shift === shift && styles.segmentTextActive]}>{shift === 'MORNING' ? 'Morning' : 'Evening'}</Text></Pressable>)}</View></View>
    {quote ? <View style={styles.quoteCard}><Text style={styles.quoteEyebrow}>{quote.chartName} · version {quote.rateChartVersion}</Text><View style={styles.receiptLine}><Text>Rate per litre</Text><Text>₹{quote.rate}</Text></View><View style={styles.receiptLine}><Text>Loan recovery</Text><Text>{formatInr(quote.loanRecovery)}</Text></View><View style={styles.receiptLine}><Text>Net payable</Text><Text style={styles.receiptTotal}>{formatInr(quote.netAmount)}</Text></View></View> : <Text style={styles.mobileMuted}>An active local rate chart is required to calculate this collection.</Text>}
    {error ? <Text style={styles.message}>{error}</Text> : null}
    <Pressable style={[styles.primaryButton, (!input || !quote || busy) && styles.buttonDisabled]} disabled={!input || !quote || busy} onPress={save}><Text style={styles.primaryButtonText}>{busy ? 'Saving…' : 'Save collection'}</Text><Check color="#fff" size={17} /></Pressable>
    <Text style={styles.mobileMuted}>Draft auto-saves on this phone. Values are stored locally before sync.</Text>
  </View>;
}

function MobileField({ label, value, onChangeText, keyboardType = 'default' }: { label: string; value: string; onChangeText: (value: string) => void; keyboardType?: 'default' | 'decimal-pad' }) {
  return <View style={styles.mobileField}><Text style={styles.inputLabel}>{label}</Text><TextInput style={styles.input} value={value} onChangeText={onChangeText} keyboardType={keyboardType} placeholderTextColor="#aab3c1" /></View>;
}

function MobileRecords() {
  const [rows, setRows] = useState<readonly SavedLocalCollection[]>([]);
  const [error, setError] = useState('');
  useEffect(() => {
    try { setRows(getMobileStore().listRecentCollections(100)); }
    catch { setError('Unable to read local collection records.'); }
  }, []);
  return <View style={styles.mobileModule}><Text style={styles.mobileSectionTitle}>Collection records</Text><Text style={styles.mobileMuted}>Latest collections saved on this phone.</Text>{error ? <Text style={styles.message}>{error}</Text> : rows.length ? rows.map((row) => <View key={row.id} style={styles.recordRow}><View style={styles.recordMain}><Text style={styles.customerResultName}>{row.customerCode} · {row.customerName}</Text><Text style={styles.mobileMuted}>{row.collectionDate} · {row.shift} · {row.quantityLiters} L</Text></View><View style={styles.recordAmount}><Text style={styles.receiptTotal}>{formatInr(row.netAmount)}</Text><Text style={row.syncStatus === 'SYNCED' ? styles.statusSynced : styles.statusPending}>{row.syncStatus}</Text></View></View>) : <Text style={styles.mobileMuted}>No collections are stored on this phone yet.</Text>}</View>;
}

function Metric({ label, value, caption, icon }: { label: string; value: string; caption: string; icon: React.ReactNode }) {
  return <View style={styles.metricMobile}><View style={styles.metricMobileTop}><Text style={styles.metricMobileLabel}>{label}</Text>{icon}</View><Text style={styles.metricMobileValue}>{value}</Text><Text style={styles.metricMobileCaption}>{caption}</Text></View>;
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, backgroundColor: '#f6f8fb' },
  muted: { color: '#7e8aa0', fontSize: 13 },
  loginRoot: { flex: 1, backgroundColor: '#101b37' },
  loginScroll: { flexGrow: 1, paddingHorizontal: 22 },
  mobileBrand: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  mobileBrandMark: { width: 38, height: 38, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: '#526df4' },
  mobileBrandName: { color: '#fff', fontSize: 17, fontWeight: '800' },
  mobileHero: { marginTop: 36, marginBottom: 24 },
  mobileEyebrow: { color: '#99a7c3', fontSize: 10, fontWeight: '700', letterSpacing: 1.4 },
  mobileTitle: { color: '#fff', fontSize: 36, lineHeight: 42, fontWeight: '800', letterSpacing: -1.6, marginTop: 11 },
  mobileDescription: { color: '#aab6cd', fontSize: 13, lineHeight: 20, marginTop: 10, maxWidth: 310 },
  mobileCard: { padding: 19, borderRadius: 16, backgroundColor: '#fff', shadowColor: '#000', shadowOpacity: .12, shadowRadius: 22, shadowOffset: { width: 0, height: 10 }, elevation: 5 },
  mobileCardHeading: { flexDirection: 'row', alignItems: 'center', gap: 9, marginBottom: 19 },
  mobileCardTitle: { color: '#202c43', fontWeight: '700', fontSize: 14 },
  inputLabel: { color: '#3c4960', fontSize: 11, fontWeight: '700', marginBottom: 7, marginTop: 13 },
  input: { height: 47, borderRadius: 10, borderWidth: 1, borderColor: '#dfe4ec', paddingHorizontal: 13, color: '#1b263d', fontSize: 13, backgroundColor: '#fff' },
  codeRow: { position: 'relative', justifyContent: 'center' },
  codeInput: { paddingRight: 48, textTransform: 'uppercase' },
  codeButton: { position: 'absolute', right: 7, width: 32, height: 32, alignItems: 'center', justifyContent: 'center', borderRadius: 8, backgroundColor: '#f1f3f8' },
  dairyNotice: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 9, paddingHorizontal: 10, marginTop: 9, marginBottom: 3, borderRadius: 9, backgroundColor: '#f7f8fb', borderWidth: 1, borderColor: '#edf0f5' },
  dairyNoticeFound: { backgroundColor: '#f2f8f5', borderColor: '#e2f0e7' },
  checkBox: { width: 25, height: 25, alignItems: 'center', justifyContent: 'center', borderRadius: 7, backgroundColor: '#e3f2e9' },
  smallLabel: { color: '#8692a3', fontSize: 8, fontWeight: '800', letterSpacing: .8 },
  dairyName: { color: '#29364b', fontSize: 11, fontWeight: '700', marginTop: 2 },
  primaryButton: { minHeight: 49, borderRadius: 10, marginTop: 21, paddingHorizontal: 15, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 9, backgroundColor: '#365cf5' },
  primaryButtonText: { color: '#fff', fontSize: 13, fontWeight: '700' },
  buttonDisabled: { opacity: .55 },
  backButton: { color: '#566783', textAlign: 'center', marginTop: 15, fontSize: 12 },
  setupNotice: { padding: 13, borderWidth: 1, borderColor: '#e8ecf3', backgroundColor: '#f8f9fc', borderRadius: 10 },
  setupTitle: { color: '#253149', fontWeight: '700', fontSize: 12 },
  setupText: { color: '#738098', fontSize: 11, lineHeight: 17, marginTop: 6 },
  message: { color: '#ad4b4b', fontSize: 11, lineHeight: 16, marginTop: 12 },
  loginFootnote: { color: '#99a3b1', fontSize: 9, lineHeight: 14, borderTopWidth: 1, borderTopColor: '#edf0f4', marginTop: 17, paddingTop: 12 },
  versionLabel: { marginTop: 20, textAlign: 'center', color: '#8190ad', fontSize: 9, letterSpacing: 1 },
  dashboardRoot: { flex: 1, backgroundColor: '#f6f8fb' },
  dashboardContent: { padding: 22, paddingTop: 62, paddingBottom: 40 },
  dashboardTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  dashboardEyebrow: { color: '#8793a7', fontSize: 9, letterSpacing: 1.1, fontWeight: '700' },
  dashboardTitle: { color: '#17243c', fontSize: 29, fontWeight: '800', marginTop: 6, letterSpacing: -1 },
  signOutButton: { width: 38, height: 38, borderRadius: 10, backgroundColor: '#fff', borderWidth: 1, borderColor: '#e6eaf1', alignItems: 'center', justifyContent: 'center' },
  dairyWelcome: { color: '#748098', fontSize: 12, marginTop: 4, marginBottom: 22 },
  metricMobile: { padding: 16, marginBottom: 12, borderRadius: 13, backgroundColor: '#fff', borderWidth: 1, borderColor: '#e8ecf2' },
  metricMobileTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  metricMobileLabel: { color: '#758198', fontSize: 11 },
  metricMobileValue: { marginTop: 13, color: '#1c2941', fontSize: 25, fontWeight: '800', letterSpacing: -.7 },
  metricMobileCaption: { marginTop: 4, color: '#9aa4b2', fontSize: 10 },
  connectionMobile: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 9 },
  onlineDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: '#39b778' },
  connectionText: { color: '#8d98aa', fontSize: 10 },
  refreshMobile: { minHeight: 42, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, marginTop: 17, borderRadius: 9, backgroundColor: '#eef2ff' },
  refreshText: { color: '#405dec', fontSize: 11, fontWeight: '700' },
  mobileNavScroll: { flexGrow: 0, marginBottom: 17, borderRadius: 11, backgroundColor: '#e9edf5' },
  mobileNav: { flexDirection: 'row', gap: 6, padding: 4 },
  mobileNavItem: { minWidth: 72, minHeight: 38, paddingHorizontal: 7, alignItems: 'center', justifyContent: 'center', borderRadius: 8 },
  mobileNavItemActive: { backgroundColor: '#fff', shadowColor: '#233456', shadowOpacity: .06, shadowRadius: 5, elevation: 1 },
  mobileNavText: { color: '#7b879b', fontSize: 10, fontWeight: '600' },
  mobileNavTextActive: { color: '#365cf5' },
  mobileSyncError: { color: '#a94f46', backgroundColor: '#fff0ee', borderColor: '#f5d5d1', borderWidth: 1, borderRadius: 9, padding: 10, marginBottom: 12, fontSize: 10, lineHeight: 15 },
  mobileModule: { padding: 15, borderRadius: 13, borderWidth: 1, borderColor: '#e8ecf2', backgroundColor: '#fff' },
  mobileModuleHeading: { marginBottom: 3 },
  mobileSectionTitle: { color: '#202d45', fontSize: 16, fontWeight: '800' },
  mobileMuted: { color: '#8793a6', fontSize: 10, lineHeight: 15, marginTop: 5 },
  mobileFormRow: { flexDirection: 'row', gap: 9 },
  mobileField: { flex: 1 },
  segmentRow: { flexDirection: 'row', gap: 6, flex: 1 },
  segment: { flex: 1, minHeight: 38, justifyContent: 'center', alignItems: 'center', borderRadius: 8, borderWidth: 1, borderColor: '#e3e8f0', backgroundColor: '#fff' },
  segmentActive: { borderColor: '#dbe2ff', backgroundColor: '#f1f4ff' },
  segmentText: { color: '#718098', fontSize: 10, fontWeight: '600' },
  segmentTextActive: { color: '#3e5ef0' },
  customerResult: { minHeight: 39, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 9, borderBottomWidth: 1, borderBottomColor: '#eef1f5' },
  customerResultCode: { color: '#4563ed', fontSize: 10, fontWeight: '700' },
  customerResultName: { flex: 1, color: '#354158', fontSize: 10, fontWeight: '600' },
  customerResultType: { color: '#8b97a9', fontSize: 9 },
  selectedCustomer: { color: '#278958', backgroundColor: '#f0f8f2', borderRadius: 7, padding: 9, marginTop: 7, fontSize: 10, fontWeight: '600' },
  quoteCard: { borderRadius: 9, padding: 12, marginTop: 13, backgroundColor: '#f7f8fc' },
  quoteEyebrow: { color: '#8490a5', fontSize: 9, fontWeight: '700', letterSpacing: .35, marginBottom: 6 },
  mobileReceipt: { alignItems: 'stretch', padding: 20, borderRadius: 14, backgroundColor: '#fff', borderWidth: 1, borderColor: '#e6ebf2' },
  receiptMark: { alignSelf: 'center', width: 38, height: 38, alignItems: 'center', justifyContent: 'center', borderRadius: 13, backgroundColor: '#e7f6ed', marginBottom: 11 },
  receiptLine: { minHeight: 32, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderBottomWidth: 1, borderBottomColor: '#edf0f5' },
  receiptActions: { flexDirection: 'row', gap: 8, marginTop: 14 },
  receiptAction: { flex: 1, minHeight: 43, alignItems: 'center', justifyContent: 'center', borderRadius: 9, backgroundColor: '#eef2ff' },
  receiptActionText: { color: '#405dec', fontSize: 10, fontWeight: '700' },
  receiptTotal: { color: '#202d45', fontSize: 11, fontWeight: '800' },
  recordRow: { minHeight: 58, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, borderBottomWidth: 1, borderBottomColor: '#edf0f5' },
  recordMain: { flex: 1 },
  recordAmount: { alignItems: 'flex-end' },
  statusSynced: { color: '#39885d', fontSize: 8, fontWeight: '700', marginTop: 3 },
  statusPending: { color: '#a77a2e', fontSize: 8, fontWeight: '700', marginTop: 3 },
});
