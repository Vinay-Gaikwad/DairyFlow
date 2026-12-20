import { createClient } from '@supabase/supabase-js';

const config = window.GAYATRI_SUPABASE_CONFIG || {};
const pendingBridgeCalls = new Map();
let bridgeSequence = 0;
let activeSession = null;
let activeMembership = null;
let activeYearId = null;
let realtimeChannel = null;
let smsConfiguredUserId = null;
let smsConfigurationPromise = null;
let suppressStorageSync = false;
const syncTimers = new Map();
const syncQueues = new Map();
const remoteRecordCache = new Map();
let workspaceRefreshTimer = null;
let workspaceRefreshPromise = null;
let pendingWorkspaceRender = false;
let workspaceRenderFrame = 0;
let reloadWorkspaceOnRender = false;
let editablePointerActive = false;
let realtimeRefreshTimers = new Map();
let ownerLoginProfileWasPresent = false;
const localSyncVersions = new Map();

function hasActiveEditableControl() {
    if (editablePointerActive) return true;
    const active = document.activeElement;
    return (active instanceof HTMLInputElement && active.type !== 'hidden')
        || active instanceof HTMLTextAreaElement
        || active instanceof HTMLSelectElement
        || (active instanceof HTMLElement && active.isContentEditable);
}

function renderWorkspaceWhenIdle(reloadFromStorage = false) {
    reloadWorkspaceOnRender ||= reloadFromStorage;
    pendingWorkspaceRender = true;
    if (hasActiveEditableControl()) {
        return;
    }
    if (workspaceRenderFrame) return;
    workspaceRenderFrame = window.requestAnimationFrame(() => {
        workspaceRenderFrame = 0;
        if (hasActiveEditableControl()) return;
        if (reloadWorkspaceOnRender) window.loadAllDataFromStorage?.();
        reloadWorkspaceOnRender = false;
        pendingWorkspaceRender = false;
        window.renderAllDairyData?.();
    });
}

document.addEventListener('focusout', () => {
    if (!pendingWorkspaceRender) return;
    window.setTimeout(() => {
        if (pendingWorkspaceRender && !hasActiveEditableControl()) renderWorkspaceWhenIdle();
    }, 0);
});

document.addEventListener('pointerdown', (event) => {
    const target = event.target;
    if (target instanceof Element && target.closest('input:not([type="hidden"]), textarea, select, [contenteditable="true"]')) {
        editablePointerActive = true;
    }
}, true);

const finishEditablePointer = () => {
    if (!editablePointerActive) return;
    editablePointerActive = false;
    if (pendingWorkspaceRender && !hasActiveEditableControl()) renderWorkspaceWhenIdle();
};
document.addEventListener('pointerup', finishEditablePointer, true);
document.addEventListener('pointercancel', finishEditablePointer, true);

function nativeRequest(type, values = {}) {
    const bridge = window.ReactNativeWebView;
    if (!bridge?.postMessage) return Promise.reject(new Error('Native secure storage is unavailable.'));
    const requestId = `gd-${Date.now()}-${++bridgeSequence}`;
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
            pendingBridgeCalls.delete(requestId);
            reject(new Error('The Android storage service did not respond.'));
        }, 12000);
        pendingBridgeCalls.set(requestId, { resolve, reject, timer });
        bridge.postMessage(JSON.stringify({ type, requestId, ...values }));
    });
}

window.addEventListener('gayatri-native-response', (event) => {
    const response = event.detail || {};
    const pending = pendingBridgeCalls.get(response.requestId);
    if (!pending) return;
    clearTimeout(pending.timer);
    pendingBridgeCalls.delete(response.requestId);
    if (response.error) pending.reject(new Error(response.error));
    else pending.resolve(response.value ?? null);
});

const secureStorage = {
    async getItem(key) {
        if (window.dairyFlow?.secureStorage) return window.dairyFlow.secureStorage.getItem(key);
        if (window.ReactNativeWebView?.postMessage) return nativeRequest('SECURE_STORAGE_GET', { key });
        return localStorage.getItem(`secure:${key}`);
    },
    async setItem(key, value) {
        if (window.dairyFlow?.secureStorage) return window.dairyFlow.secureStorage.setItem(key, value);
        if (window.ReactNativeWebView?.postMessage) return nativeRequest('SECURE_STORAGE_SET', { key, value });
        localStorage.setItem(`secure:${key}`, value);
    },
    async removeItem(key) {
        if (window.dairyFlow?.secureStorage) return window.dairyFlow.secureStorage.removeItem(key);
        if (window.ReactNativeWebView?.postMessage) return nativeRequest('SECURE_STORAGE_REMOVE', { key });
        localStorage.removeItem(`secure:${key}`);
    },
};

const supabase = config.url && config.anonKey ? createClient(config.url, config.anonKey, {
    auth: {
        storage: secureStorage,
        autoRefreshToken: true,
        persistSession: true,
        detectSessionInUrl: false,
    },
    realtime: { params: { eventsPerSecond: 10 } },
}) : null;

const keyMap = {
    gayatri_farmers_data: { type: 'farmer', scope: 'global', array: true, id: (row) => row.code },
    gayatri_collections_data: { type: 'collection', scope: 'year', array: true, id: (row) => row.id },
    gayatri_loans_data: { type: 'loan', scope: 'year', array: true, id: (row) => row.id },
    gayatri_sales_data: { type: 'sale', scope: 'year', array: true, id: (row) => row.id },
    gayatri_rates_data: { type: 'rate_settings', scope: 'global', singleton: true },
    gayatri_billing_paid_data: { type: 'billing_paid', scope: 'year', object: true },
    gayatri_savings_rate_config: { type: 'savings_settings', scope: 'global', singleton: true },
    gayatri_sale_customers_data: { type: 'sale_customer', scope: 'global', array: true, id: (row) => row.code },
    gayatri_cust_transactions_data: { type: 'customer_transaction', scope: 'year', array: true, id: (row) => row.id },
    gayatri_whole_dairy_partners_data: { type: 'whole_dairy_partner', scope: 'global', array: true, id: (row) => row.id },
    gayatri_whole_dairy_sales_data: { type: 'whole_dairy_sale', scope: 'year', array: true, id: (row) => row.id },
    gayatri_expenses_data: { type: 'expense', scope: 'year', array: true, id: (row) => row.id },
    gayatri_balance_sheet_opening_data: { type: 'balance_sheet_opening', scope: 'year', singleton: true },
};

function currentScope(spec) {
    return spec.scope === 'global' ? 'global' : activeYearId;
}

function localYearCacheKey(key, yearId = activeYearId) {
    return `gayatri_local_year:${activeMembership?.dairyId || 'pending'}:${yearId || 'none'}:${key}`;
}

function syncDirtyKey(key, scope = currentScope(keyMap[key])) {
    return `gayatri_sync_dirty:${activeMembership?.dairyId || 'pending'}:${scope || 'none'}:${key}`;
}

function syncChangesKey(key, scope = currentScope(keyMap[key])) {
    return `gayatri_sync_changes:${activeMembership?.dairyId || 'pending'}:${scope || 'none'}:${key}`;
}

function updateSyncStatus(error = false) {
    const status = document.getElementById('cloud-sync-status');
    if (!status) return;
    const pending = getPendingSyncEntries().length > 0;
    status.textContent = pending
        ? error ? '⚠ सर्व्हरवर जतन बाकी; पुन्हा प्रयत्न चालू' : '↻ सर्व्हरवर जतन चालू'
        : '✓ सर्व्हरवर जतन झाले';
    status.className = `text-xs ${pending ? 'text-yellow-200' : 'text-teal-100'}`;
    status.classList.toggle('hidden', !activeMembership);
}

function hasPendingSync(key, scope = currentScope(keyMap[key])) {
    return localStorage.getItem(syncDirtyKey(key, scope)) === 'yes';
}

function getPendingSyncEntries() {
    if (!activeMembership) return [];
    const prefix = `gayatri_sync_dirty:${activeMembership.dairyId}:`;
    const entries = [];
    for (let index = 0; index < localStorage.length; index++) {
        const storageKey = localStorage.key(index);
        if (!storageKey?.startsWith(prefix) || localStorage.getItem(storageKey) !== 'yes') continue;
        const details = storageKey.slice(prefix.length);
        const separator = details.indexOf(':');
        if (separator < 0) continue;
        const scope = details.slice(0, separator);
        const key = details.slice(separator + 1);
        if (keyMap[key] && scope !== 'none') entries.push({ key, scope });
    }
    return entries;
}

function restoreLocalYear(yearId) {
    const importedKey = `gayatri_unscoped_imported:${activeMembership.dairyId}`;
    const wasImported = localStorage.getItem(importedKey) === 'yes';
    for (const [key, spec] of Object.entries(keyMap)) {
        if (spec.scope !== 'year') continue;
        const cached = localStorage.getItem(localYearCacheKey(key, yearId));
        if (cached != null) nativeSetItem.call(localStorage, key, cached);
        else if (wasImported) nativeSetItem.call(localStorage, key, JSON.stringify(spec.array ? [] : spec.object ? {} : null));
    }
}

function localValue(key, spec) {
    const raw = localStorage.getItem(key);
    if (raw == null) return spec.array ? [] : spec.object ? {} : null;
    try { return JSON.parse(raw); } catch { return spec.array ? [] : spec.object ? {} : null; }
}

function recordRows(key, spec, value, scopeOverride = currentScope(spec)) {
    const scope = scopeOverride;
    if (scope == null) return [];
    if (spec.array) return (Array.isArray(value) ? value : []).filter((row) => row && spec.id(row) != null).map((row) => ({
        dairy_id: activeMembership.dairyId,
        financial_year_id: scope,
        record_type: spec.type,
        record_id: String(spec.id(row)),
        payload: row,
        changed_by: activeSession.user.id,
    }));
    if (spec.object) return Object.entries(value && typeof value === 'object' ? value : {}).map(([id, row]) => ({
        dairy_id: activeMembership.dairyId,
        financial_year_id: scope,
        record_type: spec.type,
        record_id: String(id),
        payload: { value: row },
        changed_by: activeSession.user.id,
    }));
    return value == null ? [] : [{
        dairy_id: activeMembership.dairyId,
        financial_year_id: scope,
        record_type: spec.type,
        record_id: 'current',
        payload: value,
        changed_by: activeSession.user.id,
    }];
}

function remoteTypeCacheKey(scope, type) {
    return `${activeMembership?.dairyId || 'pending'}:${scope}:${type}`;
}

function cacheScopeRows(rows, scope) {
    for (const [storageKey, spec] of Object.entries(keyMap)) {
        if (spec.scope === 'global' ? scope !== 'global' : scope === 'global') continue;
        if (hasPendingSync(storageKey, scope)) continue;
        const key = remoteTypeCacheKey(scope, spec.type);
        remoteRecordCache.set(key, new Map(rows
            .filter((row) => row.record_type === spec.type)
            .map((row) => [row.record_id, row.payload])));
    }
}

async function fetchRecordRows(scope, type) {
    const rows = [];
    for (let offset = 0; ; offset += 1000) {
        const { data, error } = await supabase.from('dairy_app_records').select('record_id,payload')
            .eq('dairy_id', activeMembership.dairyId).eq('financial_year_id', scope).eq('record_type', type)
            .order('record_id').range(offset, offset + 999);
        if (error) throw error;
        rows.push(...(data || []));
        if (!data || data.length < 1000) break;
    }
    return new Map(rows.map((row) => [row.record_id, row.payload]));
}

async function syncLocalStorageKey(key, requestedScope = currentScope(keyMap[key])) {
    if (!supabase || !activeMembership || !activeSession || suppressStorageSync) return;
    const spec = keyMap[key];
    if (!spec || requestedScope == null || requestedScope === 'none') return;
    if (!hasPendingSync(key, requestedScope)) return;
    const queueKey = `${requestedScope}:${key}`;
    // Keep writes for one storage key in order so a late save cannot land after a newer delete.
    const previous = syncQueues.get(queueKey) || Promise.resolve();
    const operation = previous.catch(() => undefined)
        .then(() => syncLocalStorageKeyNow(key, requestedScope));
    syncQueues.set(queueKey, operation);
    return operation.finally(() => {
        if (syncQueues.get(queueKey) === operation) syncQueues.delete(queueKey);
    });
}

async function syncLocalStorageKeyNow(key, requestedScope) {
    if (!supabase || !activeMembership || !activeSession || suppressStorageSync) return;
    const dairyId = activeMembership.dairyId;
    const userId = activeSession.user.id;
    const ensureSameWorkspace = () => {
        if (activeMembership?.dairyId !== dairyId || activeSession?.user.id !== userId) {
            throw new Error('Workspace changed during cloud sync.');
        }
    };
    const spec = keyMap[key];
    if (!spec || requestedScope == null || requestedScope === 'none') return;
    if (!hasPendingSync(key, requestedScope)) return;
    const versionKey = `${requestedScope}:${key}`;
    const version = localSyncVersions.get(versionKey) || 0;
    const localKey = spec.scope === 'year' && requestedScope !== activeYearId ? localYearCacheKey(key, requestedScope) : key;
    let local = localValue(key, spec);
    if (localKey !== key) {
        try { local = JSON.parse(localStorage.getItem(localKey) || 'null'); }
        catch { local = spec.array ? [] : spec.object ? {} : null; }
    }
    const rows = recordRows(key, spec, local, requestedScope);
    const scope = requestedScope;
    const cacheKey = remoteTypeCacheKey(scope, spec.type);
    const baseline = remoteRecordCache.get(cacheKey);
    const existing = baseline || await fetchRecordRows(scope, spec.type);
    const changesRaw = localStorage.getItem(syncChangesKey(key, scope));
    let changes = null;
    try { changes = changesRaw ? JSON.parse(changesRaw) : null; } catch { /* Old pending edit. */ }
    const changedIds = changes ? new Set(changes.upsert || []) : null;
    const changedRows = rows.filter((row) => changedIds
        ? changedIds.has(row.record_id)
        : JSON.stringify(existing.get(row.record_id)) !== JSON.stringify(row.payload));
    for (let offset = 0; offset < changedRows.length; offset += 250) {
        ensureSameWorkspace();
        const { error } = await supabase.from('dairy_app_records').upsert(changedRows.slice(offset, offset + 250), { onConflict: 'dairy_id,financial_year_id,record_type,record_id' });
        if (error) throw error;
    }
    const ids = new Set(rows.map((row) => row.record_id));
    // Only delete records removed on this device. A remote record created since the
    // last refresh must survive a save from a device with an older local copy.
    const staleIds = changes
        ? (changes.remove || []).filter((id) => !ids.has(id))
        : baseline ? [...baseline.keys()].filter((id) => !ids.has(id)) : [];
    for (let offset = 0; offset < staleIds.length; offset += 200) {
        ensureSameWorkspace();
        const { error } = await supabase.from('dairy_app_records').delete()
            .eq('dairy_id', dairyId)
            .eq('financial_year_id', scope)
            .eq('record_type', spec.type)
            .in('record_id', staleIds.slice(offset, offset + 200));
        if (error) throw error;
    }
    ensureSameWorkspace();
    if ((localSyncVersions.get(versionKey) || 0) === version) {
        nativeRemoveItem.call(localStorage, syncDirtyKey(key, scope));
        nativeRemoveItem.call(localStorage, syncChangesKey(key, scope));
        updateSyncStatus();
    }
    scheduleRealtimeRefresh();
}

function valueFromRaw(raw, spec) {
    try { return raw == null ? null : JSON.parse(raw); } catch { return null; }
}

function recordValueMap(key, spec, raw, scope) {
    return new Map(recordRows(key, spec, valueFromRaw(raw, spec), scope)
        .map((row) => [row.record_id, JSON.stringify(row.payload)]));
}

function scheduleSync(key, previousRaw, nextRaw) {
    if (suppressStorageSync || !activeMembership || !keyMap[key]) return;
    const scope = currentScope(keyMap[key]);
    if (scope == null) return;
    if (previousRaw === nextRaw) return;
    const spec = keyMap[key];
    const before = recordValueMap(key, spec, previousRaw, scope);
    const after = recordValueMap(key, spec, nextRaw, scope);
    const changesKey = syncChangesKey(key, scope);
    let prior = { upsert: [], remove: [] };
    try { prior = JSON.parse(localStorage.getItem(changesKey) || 'null') || prior; } catch { /* Rebuild below. */ }
    const upsert = new Set(prior.upsert || []);
    const remove = new Set(prior.remove || []);
    for (const [id, payload] of after) {
        if (before.get(id) === payload) continue;
        upsert.add(id);
        remove.delete(id);
    }
    for (const id of before.keys()) {
        if (after.has(id)) continue;
        remove.add(id);
        upsert.delete(id);
    }
    nativeSetItem.call(localStorage, changesKey, JSON.stringify({ upsert: [...upsert], remove: [...remove] }));
    const versionKey = `${scope}:${key}`;
    localSyncVersions.set(versionKey, (localSyncVersions.get(versionKey) || 0) + 1);
    nativeSetItem.call(localStorage, syncDirtyKey(key, scope), 'yes');
    updateSyncStatus();
    const timerKey = `${scope}:${key}`;
    clearTimeout(syncTimers.get(timerKey));
    syncTimers.set(timerKey, setTimeout(() => {
        syncLocalStorageKey(key, scope).catch((error) => {
            updateSyncStatus(true);
            console.warn('Cloud sync failed', key, error.message);
        });
    }, 300));
}

const nativeSetItem = Storage.prototype.setItem;
const nativeRemoveItem = Storage.prototype.removeItem;
Storage.prototype.setItem = function (key, value) {
    const previousRaw = this === localStorage ? this.getItem(key) : null;
    nativeSetItem.call(this, key, value);
    if (this === localStorage && keyMap[String(key)]?.scope === 'year' && activeYearId && activeMembership) {
        nativeSetItem.call(localStorage, localYearCacheKey(String(key)), String(value));
    }
    if (this === localStorage) scheduleSync(String(key), previousRaw, String(value));
};

function assignRecordValues(rows, scope, skipKeys = new Set()) {
    const byType = new Map();
    rows.forEach((row) => {
        if (row.financial_year_id !== scope) return;
        const list = byType.get(row.record_type) || [];
        list.push(row);
        byType.set(row.record_type, list);
    });
    let changed = false;
    for (const [key, spec] of Object.entries(keyMap)) {
        if (spec.scope === 'global' ? scope !== 'global' : scope === 'global') continue;
        const records = byType.get(spec.type) || [];
        if (hasPendingSync(key, scope) || skipKeys.has(`${scope}:${key}`)) continue;
        let value;
        if (spec.array) value = records.map((record) => record.payload);
        else if (spec.object) value = Object.fromEntries(records.map((record) => [record.record_id, record.payload?.value]));
        else value = records[0]?.payload ?? null;
        const serialized = JSON.stringify(value);
        if (spec.scope === 'global' || scope === activeYearId) {
            if (localStorage.getItem(key) !== serialized) {
                nativeSetItem.call(localStorage, key, serialized);
                changed = true;
            }
        }
        if (spec.scope === 'year') {
            const cacheKey = localYearCacheKey(key, scope);
            if (localStorage.getItem(cacheKey) !== serialized) nativeSetItem.call(localStorage, cacheKey, serialized);
        }
    }
    return changed;
}

async function fetchScope(scope) {
    const rows = [];
    for (let offset = 0; ; offset += 1000) {
        const { data, error } = await supabase.from('dairy_app_records')
            .select('financial_year_id,record_type,record_id,payload,updated_at')
            .eq('dairy_id', activeMembership.dairyId)
            .eq('financial_year_id', scope)
            .order('record_type').order('record_id').range(offset, offset + 999);
        if (error) throw error;
        rows.push(...(data || []));
        if (!data || data.length < 1000) break;
    }
    cacheScopeRows(rows, scope);
    return rows;
}

async function hydrateWorkspace() {
    const localSnapshots = Object.fromEntries(Object.keys(keyMap).map((key) => [key, localValue(key, keyMap[key])]));
    const importMarker = `gayatri_unscoped_imported:${activeMembership.dairyId}`;
    const previousDairyId = localStorage.getItem('gayatri_last_workspace_dairy');
    const importLegacyLocalData = localStorage.getItem(importMarker) !== 'yes'
        && (!previousDairyId || previousDairyId === activeMembership.dairyId);
    const globalRows = await fetchScope('global');
    const yearRows = activeYearId ? await fetchScope(activeYearId) : [];
    const importedRows = [];
    for (const [key, spec] of Object.entries(keyMap)) {
        if (!importLegacyLocalData) break;
        if (currentScope(spec) == null) continue;
        const remote = spec.scope === 'global' ? globalRows : yearRows;
        const known = new Set(remote.filter((row) => row.record_type === spec.type).map((row) => row.record_id));
        const local = localSnapshots[key];
        if (spec.array) {
            const missing = (Array.isArray(local) ? local : []).filter((row) => !known.has(String(spec.id(row))));
            if (missing.length) importedRows.push(...recordRows(key, spec, missing));
        } else if (spec.singleton && local != null && !known.has('current')) {
            importedRows.push(...recordRows(key, spec, local));
        } else if (spec.object) {
            for (const [id, value] of Object.entries(local && typeof local === 'object' ? local : {})) {
                if (!known.has(String(id))) importedRows.push(...recordRows(key, spec, { [id]: value }));
            }
        }
    }
    for (let offset = 0; offset < importedRows.length; offset += 250) {
        const rows = importedRows.slice(offset, offset + 250);
        const { error } = await supabase.from('dairy_app_records').upsert(rows, { onConflict: 'dairy_id,financial_year_id,record_type,record_id', ignoreDuplicates: true });
        if (error) throw error;
    }
    if (importedRows.length) {
        const [latestGlobals, latestYear] = await Promise.all([fetchScope('global'), fetchScope(activeYearId)]);
        globalRows.splice(0, globalRows.length, ...latestGlobals);
        yearRows.splice(0, yearRows.length, ...latestYear);
    }
    suppressStorageSync = true;
    try {
        assignRecordValues(globalRows, 'global');
        if (activeYearId) assignRecordValues(yearRows, activeYearId);
    } finally {
        suppressStorageSync = false;
    }
    nativeSetItem.call(localStorage, importMarker, 'yes');
    nativeSetItem.call(localStorage, 'gayatri_last_workspace_dairy', activeMembership.dairyId);
    updateSyncStatus();
    renderWorkspaceWhenIdle(true);
}

async function fetchFinancialYears() {
    const { data, error } = await supabase.from('dairy_financial_years')
        .select('id,label,start_date,end_date,is_active')
        .eq('dairy_id', activeMembership.dairyId)
        .order('start_date', { ascending: false });
    if (error) throw error;
    return data || [];
}

function dateIsoLocal(value) {
    const date = new Date(value);
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function normalizeLoginId(value) {
    const loginId = String(value || '').trim().toLowerCase();
    if (loginId.includes('@')) return { email: loginId, phone: null };
    if (!/^[a-z0-9._-]{3,40}$/.test(loginId)) throw new Error('Enter a valid user ID.');
    const phoneCandidate = /^[+]?[0-9]{10,15}$/.test(loginId) ? loginId : null;
    const normalizedPhone = phoneCandidate
        ? phoneCandidate.startsWith('+') ? phoneCandidate : phoneCandidate.length === 10 ? `+91${phoneCandidate}` : `+${phoneCandidate}`
        : null;
    return { email: `${loginId}@users.gayatridairy.app`, phone: normalizedPhone };
}

async function resolveMembership(session) {
    const { data: memberships, error } = await supabase.from('dairy_users')
        .select('dairy_id,role,active')
        .eq('user_id', session.user.id)
        .eq('active', true);
    if (error) throw error;
    if (!memberships?.length) {
        const error = new Error('This login is not assigned to a dairy. Ask the owner to add your account.');
        error.code = 'DAIRY_MEMBERSHIP_REMOVED';
        throw error;
    }
    if (memberships.length > 1) throw new Error('This login belongs to more than one dairy. Contact the dairy owner.');
    const { data: dairy, error: dairyError } = await supabase.from('dairies')
        .select('id,name,dairy_code')
        .eq('id', memberships[0].dairy_id)
        .single();
    if (dairyError) throw dairyError;
    return { dairyId: dairy.id, dairyName: dairy.name, dairyCode: dairy.dairy_code, role: memberships[0].role };
}

function hideStartupScreen() {
    document.getElementById('app-startup')?.classList.add('hidden');
}

function showLoginAfterSignOut() {
    hideStartupScreen();
    document.getElementById('session-recovery')?.classList.add('hidden');
    document.getElementById('financial-year-required')?.classList.add('hidden');
    document.getElementById('login-error')?.classList.add('hidden');
    const loginError = document.getElementById('login-error');
    if (loginError) loginError.textContent = '';
    document.getElementById('login-form')?.reset();
    document.getElementById('login-gate')?.classList.remove('hidden');
    window.gayatriIsAdmin = false;
    window.gayatriCurrentFinancialYear = null;
    window.gayatriFinancialYears = [];
}

function showGateError(message) {
    document.getElementById('login-gate')?.classList.remove('hidden');
    hideStartupScreen();
    const error = document.getElementById('login-error');
    if (error) {
        error.textContent = message;
        error.classList.remove('hidden');
    }
}

function setRolePresentation() {
    const isAdmin = ['OWNER', 'MANAGER'].includes(activeMembership.role);
    window.gayatriIsAdmin = isAdmin;
    document.querySelectorAll('.admin-only').forEach((element) => element.classList.toggle('hidden', !isAdmin));
    const membershipName = String(activeMembership.dairyName || '').trim();
    const legacyNames = new Set(['Gayatri Dudh Dairy', 'गायत्री दूध डेअरी', 'Gayatri Milk Collection Shirala', 'गायत्री दुग्ध संकलन शिराळा']);
    document.getElementById('app-title').title = !membershipName || legacyNames.has(membershipName)
        ? 'Gayatri Dudh Sankalen'
        : membershipName;
    const wholeTab = document.getElementById('cust-subtab-btn-whole-dairy-sale');
    const wholePanel = document.getElementById('cust-subcontent-whole-dairy-sale');
    const individualTab = document.getElementById('cust-subtab-btn-individual-sale');
    if (!isAdmin) {
        wholeTab?.classList.add('hidden');
        wholePanel?.classList.add('hidden');
        individualTab?.classList.add('hidden');
        document.querySelectorAll('#admin-subcontent-loans button, #admin-subcontent-savings button, #admin-subcontent-bonus button').forEach((item) => item.setAttribute('disabled', 'disabled'));
    }
}

function makeSmsDeviceToken() {
    const bytes = new Uint8Array(32);
    window.crypto.getRandomValues(bytes);
    return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function requestAndroidSmsSync(session) {
    if (!window.ReactNativeWebView?.postMessage || !activeMembership || activeMembership.role !== 'OWNER' || !session) return;
    if (smsConfiguredUserId === session.user.id) return;
    if (smsConfigurationPromise) return smsConfigurationPromise;
    smsConfigurationPromise = (async () => {
        const deviceRefKey = 'gayatri_sms_device_ref';
        const deviceRef = await secureStorage.getItem(deviceRefKey) || window.crypto.randomUUID();
        await secureStorage.setItem(deviceRefKey, deviceRef);
        const deviceToken = makeSmsDeviceToken();
        const { error } = await supabase.rpc('register_dairy_sms_device', { p_device_ref: deviceRef, p_token: deviceToken });
        if (error) throw error;
        window.ReactNativeWebView.postMessage(JSON.stringify({
            type: 'SMS_CONFIGURE',
            url: config.url,
            anonKey: config.anonKey,
            deviceToken,
        }));
        smsConfiguredUserId = session.user.id;
    })();
    try {
        await smsConfigurationPromise;
    } catch (error) {
        console.warn('Could not register Android background SMS', error.message);
    } finally {
        smsConfigurationPromise = null;
    }
}

function showSessionRecovery(reason) {
    const gate = document.getElementById('login-gate');
    const recovery = document.getElementById('session-recovery');
    const message = document.getElementById('session-recovery-message');
    gate?.classList.add('hidden');
    hideStartupScreen();
    document.getElementById('financial-year-required')?.classList.add('hidden');
    if (message) message.textContent = reason
        ? `तुमचे जतन केलेले लॉगिन कायम आहे. कनेक्शन पुन्हा तपासून प्रयत्न करा. (${reason})`
        : 'तुमचे जतन केलेले लॉगिन कायम आहे. इंटरनेट जोडून पुन्हा प्रयत्न करा.';
    recovery?.classList.remove('hidden');
}

function isRevokedAuthError(error) {
    const status = Number(error?.status);
    const code = String(error?.code || '').toLowerCase();
    const message = String(error?.message || '').toLowerCase();
    return status === 401 || status === 403
        || ['user_not_found', 'session_not_found', 'refresh_token_not_found', 'invalid_jwt'].includes(code)
        || message.includes('user not found')
        || message.includes('invalid refresh token');
}

async function refreshWorkspaceFromCloud() {
    if (!supabase || !activeSession || !activeMembership) return false;
    if (workspaceRefreshPromise) return workspaceRefreshPromise;
    const expectedUserId = activeSession.user.id;
    const expectedDairyId = activeMembership.dairyId;
    const pendingAtStart = new Set(getPendingSyncEntries().map(({ key, scope }) => `${scope}:${key}`));
    const versionsAtStart = new Map(localSyncVersions);
    workspaceRefreshPromise = (async () => {
        const { data: userData, error: userError } = await supabase.auth.getUser();
        if (userError) {
            if (isRevokedAuthError(userError)) {
                await api.signOut();
                return false;
            }
            throw userError;
        }
        if (!userData?.user || userData.user.id !== expectedUserId) {
            await api.signOut();
            return false;
        }

        const { data: membership, error: membershipError } = await supabase.from('dairy_users')
            .select('dairy_id,role,active')
            .eq('dairy_id', expectedDairyId)
            .eq('user_id', expectedUserId)
            .maybeSingle();
        if (membershipError) throw membershipError;
        if (!membership?.active) {
            await api.signOut();
            return false;
        }
        if (membership.role !== activeMembership.role) {
            activeMembership.role = membership.role;
            setRolePresentation();
        }

        if (membership.role === 'OWNER' && ownerLoginProfileWasPresent) {
            const { data: loginProfile, error: profileError } = await supabase.from('dairy_login_profiles')
                .select('user_id')
                .eq('dairy_id', expectedDairyId)
                .eq('user_id', expectedUserId)
                .maybeSingle();
            if (profileError) throw profileError;
            if (!loginProfile) {
                await api.signOut();
                return false;
            }
        }

        const years = await fetchFinancialYears();
        const activeYear = years.find((year) => year.is_active);
        window.gayatriFinancialYears = years;
        let yearChanged = false;
        if (activeYear && activeYear.id !== activeYearId) {
            activeYearId = activeYear.id;
            window.gayatriCurrentFinancialYear = activeYear;
            nativeSetItem.call(localStorage, 'gayatri_active_financial_year', activeYear.id);
            restoreLocalYear(activeYear.id);
            yearChanged = true;
        }
        if (!activeYear) {
            yearChanged = activeYearId !== null;
            activeYearId = null;
            window.gayatriCurrentFinancialYear = null;
            document.getElementById('financial-year-required')?.classList.remove('hidden');
            window.populateFinancialYearSelect?.(years);
            if (yearChanged) {
                renderWorkspaceWhenIdle(true);
            }
            return yearChanged;
        }
        window.populateFinancialYearSelect?.(years);

        const [globalRows, yearRows] = await Promise.all([fetchScope('global'), fetchScope(activeYearId)]);
        if (activeSession?.user.id !== expectedUserId || activeMembership?.dairyId !== expectedDairyId) return false;
        const skipKeys = new Set(pendingAtStart);
        for (const [key, version] of localSyncVersions) {
            if (versionsAtStart.get(key) !== version) skipKeys.add(key);
        }
        suppressStorageSync = true;
        let changed;
        try {
            const globalChanged = assignRecordValues(globalRows, 'global', skipKeys);
            const yearDataChanged = assignRecordValues(yearRows, activeYearId, skipKeys);
            changed = globalChanged || yearDataChanged || yearChanged;
        } finally {
            suppressStorageSync = false;
        }
        document.getElementById('financial-year-required')?.classList.add('hidden');
        if (changed) {
            renderWorkspaceWhenIdle(true);
        }
        return changed;
    })().catch((error) => {
        console.warn('Scheduled dairy refresh failed', error.message);
        return false;
    }).finally(() => { workspaceRefreshPromise = null; });
    return workspaceRefreshPromise;
}

function startWorkspaceRefreshTimer() {
    if (workspaceRefreshTimer) clearInterval(workspaceRefreshTimer);
    workspaceRefreshTimer = window.setInterval(() => {
        void api.runSyncNow().catch((error) => {
            updateSyncStatus(true);
            console.warn('Scheduled dairy sync failed', error.message);
        }).finally(() => { void refreshWorkspaceFromCloud(); });
    }, 60_000);
}

function scheduleRealtimeRefresh() {
    clearTimeout(realtimeRefreshTimers.get('workspace'));
    realtimeRefreshTimers.set('workspace', setTimeout(() => { void refreshWorkspaceFromCloud(); }, 300));
}

async function setupRealtime() {
    if (realtimeChannel) await supabase.removeChannel(realtimeChannel);
    realtimeChannel = supabase.channel(`dairy-records-${activeMembership.dairyId}`)
        .on('postgres_changes', {
            event: '*', schema: 'public', table: 'dairy_app_records',
            filter: `dairy_id=eq.${activeMembership.dairyId}`,
        }, (payload) => {
            const scope = payload.new?.financial_year_id ?? payload.old?.financial_year_id;
            if (scope === 'global' || scope === activeYearId) scheduleRealtimeRefresh();
        })
        .on('postgres_changes', {
            event: 'INSERT', schema: 'public', table: 'dairy_sms_outbox',
            filter: `dairy_id=eq.${activeMembership.dairyId}`,
        }, () => {
            if (window.ReactNativeWebView?.postMessage && activeMembership.role === 'OWNER') {
                window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'SMS_POLL_NOW' }));
            }
        })
        .subscribe();
    startWorkspaceRefreshTimer();
}

async function prepareWorkspace(session) {
    activeSession = session;
    const membership = await resolveMembership(session);
    activeMembership = membership;
    startWorkspaceRefreshTimer();
    setRolePresentation();
    ownerLoginProfileWasPresent = false;
    if (membership.role === 'OWNER') {
        try {
            const { data, error } = await supabase.from('dairy_login_profiles').select('user_id')
                .eq('dairy_id', membership.dairyId).eq('user_id', session.user.id).maybeSingle();
            if (error) throw error;
            ownerLoginProfileWasPresent = Boolean(data);
        } catch (error) {
            console.warn('Owner login profile could not be checked', error.message);
        }
    }
    const years = await fetchFinancialYears();
    const activeYear = years.find((year) => year.is_active);
    window.gayatriFinancialYears = years;
    if (!activeYear) {
        document.getElementById('login-gate').classList.add('hidden');
        if (membership.role === 'OWNER' || membership.role === 'MANAGER') {
            document.getElementById('financial-year-required').classList.remove('hidden');
            const currentDate = new Date();
            const fiscalStartYear = currentDate.getFullYear() - (currentDate.getMonth() < 3 ? 1 : 0);
            const start = dateIsoLocal(new Date(fiscalStartYear, 3, 1));
            const end = dateIsoLocal(new Date(fiscalStartYear + 1, 2, 31));
            document.getElementById('required-year-start').value = start;
            document.getElementById('required-year-end').value = end;
            document.getElementById('required-year-label').value = `${start.substring(0, 4)}–${end.substring(2, 4)}`;
        } else {
            throw new Error('The dairy owner must create an active financial year before users can start work.');
        }
        return false;
    }
    activeYearId = activeYear.id;
    window.gayatriCurrentFinancialYear = activeYear;
    nativeSetItem.call(localStorage, 'gayatri_active_financial_year', activeYear.id);
    restoreLocalYear(activeYear.id);
    document.getElementById('login-gate').classList.add('hidden');
    document.getElementById('financial-year-required').classList.add('hidden');
    loadAllDataFromStorage();
    await hydrateWorkspace();
    if (window.gayatriIsAdmin && typeof window.applyPhotoMilkRateCharts === 'function') {
        await window.applyPhotoMilkRateCharts().catch((error) => {
            console.warn('Milk photo rate charts could not be published', error.message);
        });
    }
    await api.runSyncNow().catch((reason) => console.warn('Pending cloud edits could not be synced yet', reason.message));
    window.switchTab?.('milk-collection');
    window.populateFinancialYearSelect?.(years);
    await setupRealtime();
    await requestAndroidSmsSync(session);
    return true;
}

async function boot() {
    if (!supabase) {
        showGateError('Supabase configuration is missing from this build.');
        return;
    }
    try { await api.restoreSession(); }
    catch (reason) {
        if (reason?.code === 'DAIRY_MEMBERSHIP_REMOVED') {
            await api.signOut();
            return;
        }
        console.warn('Saved session could not connect to the dairy workspace', reason.message);
        showSessionRecovery(reason instanceof Error ? reason.message : null);
    }
}

const api = {
    client: supabase,
    get session() { return activeSession; },
    get membership() { return activeMembership; },
    get financialYearId() { return activeYearId; },
    get currentFinancialYear() { return window.gayatriCurrentFinancialYear || null; },
    async restoreSession() {
        if (!supabase) throw new Error('Supabase is not configured.');
        const { data: { session }, error } = await supabase.auth.getSession();
        if (error) throw error;
        if (!session) {
            document.getElementById('session-recovery')?.classList.add('hidden');
            document.getElementById('login-gate')?.classList.remove('hidden');
            hideStartupScreen();
            return false;
        }
        await prepareWorkspace(session);
        document.getElementById('session-recovery')?.classList.add('hidden');
        hideStartupScreen();
        return true;
    },
    async signIn(loginId, password) {
        if (!supabase) throw new Error('Supabase is not configured.');
        const credentials = normalizeLoginId(loginId);
        let data;
        let error;
        ({ data, error } = await supabase.auth.signInWithPassword({ email: credentials.email, password }));
        if (error && credentials.phone) ({ data, error } = await supabase.auth.signInWithPassword({ phone: credentials.phone, password }));
        if (error || !data?.session) throw new Error('वापरकर्ता ID किंवा पासवर्ड चुकीचा आहे.');
        activeSession = data.session;
        try { await prepareWorkspace(data.session); }
        catch (reason) {
            if (reason?.code === 'DAIRY_MEMBERSHIP_REMOVED') {
                activeSession = null;
                await supabase.auth.signOut({ scope: 'local' });
                throw new Error('This login has been removed from the dairy. Contact the administrator.');
            }
            showSessionRecovery(reason instanceof Error ? reason.message : null);
            throw reason;
        }
        return activeMembership;
    },
    async signOut() {
        const deviceRef = await secureStorage.getItem('gayatri_sms_device_ref').catch(() => null);
        if (window.ReactNativeWebView?.postMessage) window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'SMS_CLEAR' }));
        if (deviceRef && activeMembership?.role === 'OWNER') {
            try {
                const { error } = await supabase.rpc('revoke_dairy_sms_device', { p_device_ref: deviceRef });
                if (error) console.warn('Could not revoke Android SMS device', error.message);
            } catch (error) { console.warn('Could not revoke Android SMS device', error.message); }
        }
        await secureStorage.removeItem('gayatri_sms_device_ref').catch(() => {});
        smsConfiguredUserId = null;
        if (realtimeChannel) await supabase.removeChannel(realtimeChannel);
        realtimeChannel = null;
        if (workspaceRefreshTimer) clearInterval(workspaceRefreshTimer);
        workspaceRefreshTimer = null;
        for (const timer of realtimeRefreshTimers.values()) clearTimeout(timer);
        realtimeRefreshTimers.clear();
        ownerLoginProfileWasPresent = false;
        activeMembership = null;
        activeSession = null;
        activeYearId = null;
        await supabase?.auth.signOut({ scope: 'local' });
        showLoginAfterSignOut();
    },
    async createUser(input) {
        const { data, error } = await supabase.functions.invoke('create-dairy-user', { body: input });
        if (error) throw new Error(data?.error || error.message || 'वापरकर्ता तयार झाला नाही.');
        if (data?.error) throw new Error(data.error);
        return data;
    },
    async manageUser(input) {
        const { data, error } = await supabase.functions.invoke('manage-dairy-user', { body: input });
        if (error) throw new Error(data?.error || error.message || 'वापरकर्ता खाते अपडेट झाले नाही.');
        if (data?.error) throw new Error(data.error);
        return data;
    },
    async listUsers() {
        const [{ data: profiles, error: profileError }, { data: memberships, error: memberError }] = await Promise.all([
            supabase.from('dairy_login_profiles').select('user_id,login_id,display_name,created_at').eq('dairy_id', activeMembership.dairyId).order('created_at'),
            supabase.from('dairy_users').select('user_id,role,active').eq('dairy_id', activeMembership.dairyId).eq('role', 'OPERATOR').eq('active', true),
        ]);
        if (profileError) throw profileError;
        if (memberError) throw memberError;
        const activeIds = new Set((memberships || []).map((membership) => membership.user_id));
        return (profiles || []).filter((profile) => activeIds.has(profile.user_id));
    },
    async listYears() { return fetchFinancialYears(); },
    async createYear(label, startDate, endDate) {
        const { data, error } = await supabase.rpc('create_dairy_financial_year', { p_label: label, p_start_date: startDate, p_end_date: endDate });
        if (error) throw error;
        const created = Array.isArray(data) ? data[0] : data;
        if (created?.id) return created;
        const years = await fetchFinancialYears();
        const fallback = years.find((year) => year.label === label && year.start_date === startDate && year.end_date === endDate);
        if (!fallback) throw new Error('आर्थिक वर्ष सेव्ह झाले, पण त्याची नोंद पुन्हा मिळाली नाही. वर्षांची यादी रीफ्रेश करून तपासा.');
        return fallback;
    },
    async switchYear(id) {
        await api.runSyncNow();
        const { data: target, error: targetError } = await supabase.from('dairy_financial_years').select('id')
            .eq('dairy_id', activeMembership.dairyId).eq('id', id).maybeSingle();
        if (targetError) throw targetError;
        if (!target) throw new Error('निवडलेले आर्थिक वर्ष या डेअरीसाठी उपलब्ध नाही.');
        const { error } = await supabase.rpc('activate_dairy_financial_year', { p_year_id: id });
        if (error) throw error;
        activeYearId = id;
        const years = await fetchFinancialYears();
        window.gayatriFinancialYears = years;
        window.gayatriCurrentFinancialYear = years.find((year) => year.id === id) || null;
        if (!window.gayatriCurrentFinancialYear?.is_active) throw new Error('आर्थिक वर्ष सक्रिय झाले नाही. पुन्हा प्रयत्न करा.');
        restoreLocalYear(id);
        nativeSetItem.call(localStorage, 'gayatri_active_financial_year', id);
        await hydrateWorkspace();
        window.populateFinancialYearSelect?.(years);
        document.getElementById('financial-year-required')?.classList.add('hidden');
        await requestAndroidSmsSync(activeSession);
        return years;
    },
    async saveOpeningBalance(value) {
        localStorage.setItem('gayatri_balance_sheet_opening_data', JSON.stringify(value));
        await syncLocalStorageKey('gayatri_balance_sheet_opening_data');
    },
    async getSmsQueueStatus() {
        const { data, error } = await supabase.from('dairy_sms_outbox').select('status,last_error,attempts').eq('dairy_id', activeMembership.dairyId).order('created_at', { ascending: false }).limit(50);
        if (error) throw error;
        return data || [];
    },
    async enqueueCollectionSms(entry, farmer) {
        if (!entry || !farmer?.phone || !activeMembership || !supabase) return false;
        const digits = String(farmer.phone).replace(/[^0-9+]/g, '');
        const phone = digits.startsWith('+') ? digits : digits.length === 10 ? `+91${digits}` : `+${digits}`;
        const message = [
            `नमस्कार ${farmer.name}, गायत्री दूध संकलन.`,
            `दिनांक: ${entry.date} | सत्र: ${entry.shift}`,
            `दूध: ${entry.milkType} | प्रमाण: ${Number(entry.liters || 0).toFixed(1)} लि.`,
            `FAT: ${Number(entry.fat || 0).toFixed(1)}% | SNF: ${Number(entry.snf || 0).toFixed(1)}%`,
            `दर: ₹${Number(entry.rate || 0).toFixed(2)}/लि. | एकूण: ₹${Number(entry.gross || 0).toFixed(2)}`,
            `बचत कपात: ₹${Number(entry.savingsDed || 0).toFixed(2)} | कर्ज कपात: ₹${Number(entry.loanDed || 0).toFixed(2)}`,
            `निव्वळ देय: ₹${Number(entry.net || 0).toFixed(2)}. धन्यवाद!`,
        ].join('\n');
        const { error } = await supabase.from('dairy_sms_outbox').upsert({
            dairy_id: activeMembership.dairyId,
            financial_year_id: activeYearId,
            collection_ref: String(entry.id),
            recipient_phone: phone,
            message,
            created_by: activeSession.user.id,
        }, { onConflict: 'dairy_id,collection_ref', ignoreDuplicates: true });
        if (error) {
            console.warn('Collection SMS was queued locally but cloud enqueue failed', error.message);
            return false;
        }
        return true;
    },
    async changePassword(currentPassword, nextPassword) {
        if (!activeSession?.user) throw new Error('Sign in before changing your password.');
        const credentials = activeSession.user.email
            ? { email: activeSession.user.email, password: currentPassword }
            : activeSession.user.phone
                ? { phone: activeSession.user.phone, password: currentPassword }
                : null;
        if (!credentials) throw new Error('This account has no password login identifier.');
        const { data, error: verifyError } = await supabase.auth.signInWithPassword(credentials);
        if (verifyError || !data?.session) throw new Error('The current password is incorrect.');
        activeSession = data.session;
        const { error } = await supabase.auth.updateUser({ password: nextPassword });
        if (error) throw error;
        return true;
    },
    async runSyncNow() {
        await Promise.all(getPendingSyncEntries().map(({ key, scope }) => syncLocalStorageKey(key, scope)));
        updateSyncStatus();
    },
    async syncKeys(keys) {
        await Promise.all(keys.filter((key) => keyMap[key] && hasPendingSync(key))
            .map((key) => syncLocalStorageKey(key)));
        updateSyncStatus();
    },
    async refreshNow() {
        const changed = await refreshWorkspaceFromCloud();
        await api.runSyncNow();
        return changed;
    },
};

window.gayatriCloud = api;
window.addEventListener('load', () => {
    void boot().catch((reason) => {
        console.error('Gayatri dairy startup failed', reason);
        showSessionRecovery(reason instanceof Error ? reason.message : null);
    }).finally(() => {
        if (window.ReactNativeWebView?.postMessage) {
            window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'WEB_APP_READY' }));
        }
    });
});
window.addEventListener('online', () => {
    if (activeMembership) void refreshWorkspaceFromCloud().then(() => api.runSyncNow()).catch((error) => console.warn('Reconnect sync failed', error.message));
});
window.addEventListener('focus', () => { if (activeMembership) void refreshWorkspaceFromCloud(); });
document.addEventListener('visibilitychange', () => {
    if (!document.hidden && activeMembership) void refreshWorkspaceFromCloud();
});

if (supabase) {
    supabase.auth.onAuthStateChange((event, session) => {
        activeSession = session;
        if (!session && activeMembership && event === 'SIGNED_OUT') {
            if (window.ReactNativeWebView?.postMessage) window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'SMS_CLEAR' }));
            activeMembership = null;
            activeYearId = null;
            ownerLoginProfileWasPresent = false;
            smsConfiguredUserId = null;
            smsConfigurationPromise = null;
            if (workspaceRefreshTimer) clearInterval(workspaceRefreshTimer);
            workspaceRefreshTimer = null;
            if (realtimeChannel) void supabase.removeChannel(realtimeChannel);
            realtimeChannel = null;
            activeSession = null;
            showLoginAfterSignOut();
            return;
        }
        if (session) void requestAndroidSmsSync(session);
    });
}

window.restoreDairySession = async function () {
    const button = document.getElementById('session-retry-button');
    if (button) button.disabled = true;
    try { await api.restoreSession(); }
    catch (reason) { showSessionRecovery(reason instanceof Error ? reason.message : null); }
    finally { if (button) button.disabled = false; }
};
