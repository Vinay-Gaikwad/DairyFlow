import { describe, expect, it } from 'vitest';
import worker from './index.js';

describe('dairy lookup worker', () => {
  it('rejects unsupported routes without calling Supabase', async () => {
    const request = new Request('https://api.example.test/not-found');
    const result = await worker.fetch(request, {
      SUPABASE_URL: '', SUPABASE_ANON_KEY: '', ALLOWED_ORIGINS: '',
      DAIRY_CODE_LIMITER: { async limit() { return { success: true }; } },
      ASSETS: { fetch: async () => new Response('Not found', { status: 404 }) },
    });
    expect(result.status).toBe(404);
  });

  it('rejects an origin that was not explicitly configured', async () => {
    const request = new Request('https://api.example.test/api/dairy/resolve', {
      method: 'POST', headers: { origin: 'https://unknown.example' },
    });
    const result = await worker.fetch(request, {
      SUPABASE_URL: '', SUPABASE_ANON_KEY: '', ALLOWED_ORIGINS: 'https://app.example',
      DAIRY_CODE_LIMITER: { async limit() { return { success: true }; } },
      ASSETS: { fetch: async () => new Response('Not found', { status: 404 }) },
    });
    expect(result.status).toBe(403);
  });

  it('serves the remotely updateable frontend without caching it', async () => {
    const request = new Request('https://api.example.test/app/gayatri.html');
    const result = await worker.fetch(request, {
      SUPABASE_URL: '', SUPABASE_ANON_KEY: '', ALLOWED_ORIGINS: '',
      DAIRY_CODE_LIMITER: { async limit() { return { success: true }; } },
      ASSETS: { fetch: async () => new Response('<!doctype html><html></html>', { headers: { 'content-type': 'text/html' } }) },
    });
    expect(result.status).toBe(200);
    expect(result.headers.get('cache-control')).toBe('no-store, max-age=0');
    expect(await result.text()).toContain('<!doctype html>');
  });
});
