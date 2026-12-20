import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

class TestStorage {
    items = new Map();
    get length() { return this.items.size; }
    key(index) { return [...this.items.keys()][index] ?? null; }
    getItem(key) { return this.items.get(String(key)) ?? null; }
    setItem(key, value) { this.items.set(String(key), String(value)); }
    removeItem(key) { this.items.delete(String(key)); }
}

const localStorage = new TestStorage();
const remote = new Map([
    ['1', { code: 1, name: 'First' }],
    ['2', { code: 2, name: 'Second' }],
]);
let failNextUpload = false;
const query = {
    upsert: async (rows) => {
        if (failNextUpload) {
            failNextUpload = false;
            return { error: new Error('Offline') };
        }
        for (const row of rows) remote.set(row.record_id, row.payload);
        return { error: null };
    },
    delete() {
        return {
            eq() { return this; },
            async in(_column, ids) {
                for (const id of ids) remote.delete(id);
                return { error: null };
            },
        };
    },
};
const document = { addEventListener() {}, getElementById() { return null; } };
const window = {
    GAYATRI_SUPABASE_CONFIG: { url: 'https://test.invalid', anonKey: 'test' },
    addEventListener() {}, setTimeout() { return 1; }, requestAnimationFrame() { return 1; },
};
const source = readFileSync(new URL('../src/gayatri-cloud.js', import.meta.url), 'utf8')
    .replace("import { createClient } from '@supabase/supabase-js';", 'const createClient = globalThis.__createClient;');
const testCode = `${source}\n globalThis.__test = {
    setIdentity() { activeSession = { user: { id: 'user' } }; activeMembership = { dairyId: 'dairy' }; activeYearId = 'year'; },
    setBaseline(rows) { remoteRecordCache.set(remoteTypeCacheKey('global', 'farmer'), new Map(rows)); },
    sync: () => api.syncKeys(['gayatri_farmers_data']),
};`;
const context = {
    window, document, localStorage, Storage: TestStorage, console,
    setTimeout: () => 1, clearTimeout() {},
    __createClient: () => ({ from: () => query, auth: { onAuthStateChange() {} } }),
};
context.globalThis = context;
runInNewContext(testCode, context, { filename: 'gayatri-cloud.js' });
context.__test.setIdentity();
context.__test.setBaseline(remote);
localStorage.items.set('gayatri_farmers_data', JSON.stringify([...remote.values()]));

// Another device changes row 2 and adds row 3 while this device edits row 1.
localStorage.setItem('gayatri_farmers_data', JSON.stringify([
    { code: 1, name: 'Edited' }, { code: 2, name: 'Second' },
]));
remote.set('2', { code: 2, name: 'Changed elsewhere' });
remote.set('3', { code: 3, name: 'Added elsewhere' });
await context.__test.sync();
assert.equal(remote.get('1').name, 'Edited');
assert.equal(remote.get('2').name, 'Changed elsewhere');
assert.equal(remote.get('3').name, 'Added elsewhere');

// A local deletion must remove only its own row, preserving a new remote row.
localStorage.setItem('gayatri_farmers_data', JSON.stringify([{ code: 1, name: 'Edited' }]));
remote.set('4', { code: 4, name: 'New elsewhere' });
await context.__test.sync();
assert.equal(remote.has('2'), false);
assert.equal(remote.get('3').name, 'Added elsewhere');
assert.equal(remote.get('4').name, 'New elsewhere');

// A failed upload stays pending and can be retried without losing other data.
localStorage.setItem('gayatri_farmers_data', JSON.stringify([{ code: 1, name: 'Retried' }]));
failNextUpload = true;
await assert.rejects(context.__test.sync());
assert.equal(localStorage.getItem('gayatri_sync_dirty:dairy:global:gayatri_farmers_data'), 'yes');
remote.set('5', { code: 5, name: 'Concurrent' });
await context.__test.sync();
assert.equal(remote.get('1').name, 'Retried');
assert.equal(remote.get('5').name, 'Concurrent');
console.log('SMOKE_CLOUD_SYNC:PASS');
