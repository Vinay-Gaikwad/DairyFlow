interface RateLimitBinding {
  limit(input: { key: string }): Promise<{ success: boolean }>;
}

interface Env {
  SUPABASE_URL: string;
  SUPABASE_ANON_KEY: string;
  ALLOWED_ORIGINS: string;
  DAIRY_CODE_LIMITER: RateLimitBinding;
  ASSETS: { fetch(request: Request): Promise<Response> };
}

interface DairyLookup {
  dairy_id: string;
  dairy_name: string;
}

function response(body: unknown, status: number, origin: string | null, allowed: ReadonlySet<string>): Response {
  const headers = new Headers({
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  });
  if (origin && allowed.has(origin)) {
    headers.set('access-control-allow-origin', origin);
    headers.set('vary', 'Origin');
  }
  return new Response(body === null ? null : JSON.stringify(body), { status, headers });
}

function isDairyLookup(value: unknown): value is DairyLookup {
  if (!value || typeof value !== 'object') return false;
  const row = value as Record<string, unknown>;
  return typeof row.dairy_id === 'string' && typeof row.dairy_name === 'string';
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const allowedOrigins = new Set(env.ALLOWED_ORIGINS.split(',').map((value) => value.trim()).filter(Boolean));
    const origin = request.headers.get('origin');
    if (origin && !allowedOrigins.has(origin)) return response({ error: 'Origin is not allowed' }, 403, null, allowedOrigins);

    if (request.method === 'OPTIONS') {
      const result = response(null, 204, origin, allowedOrigins);
      if (origin && allowedOrigins.has(origin)) {
        result.headers.set('access-control-allow-methods', 'POST, OPTIONS');
        result.headers.set('access-control-allow-headers', 'content-type');
        result.headers.set('access-control-max-age', '600');
      }
      return result;
    }
    const pathname = new URL(request.url).pathname;
    if (pathname !== '/api/dairy/resolve') {
      const asset = await env.ASSETS.fetch(request);
      const headers = new Headers(asset.headers);
      if (pathname.startsWith('/app/')) headers.set('cache-control', 'no-store, max-age=0');
      return new Response(asset.body, { status: asset.status, statusText: asset.statusText, headers });
    }
    if (request.method !== 'POST') {
      return response({ error: 'Not found' }, 404, origin, allowedOrigins);
    }
    if (!env.SUPABASE_URL || !env.SUPABASE_ANON_KEY) {
      return response({ error: 'Dairy lookup is not configured' }, 503, origin, allowedOrigins);
    }

    const ip = request.headers.get('cf-connecting-ip') ?? 'unknown';
    const rate = await env.DAIRY_CODE_LIMITER.limit({ key: `resolve:${ip}` });
    if (!rate.success) return response({ error: 'Too many lookup attempts. Try again shortly.' }, 429, origin, allowedOrigins);

    if (!request.headers.get('content-type')?.toLowerCase().includes('application/json')) {
      return response({ error: 'Expected JSON request body' }, 415, origin, allowedOrigins);
    }
    const rawBody = await request.text();
    if (rawBody.length > 256) return response({ error: 'Request body is too large' }, 413, origin, allowedOrigins);

    let dairyCode: unknown;
    try {
      dairyCode = (JSON.parse(rawBody) as { dairyCode?: unknown }).dairyCode;
    } catch {
      return response({ error: 'Invalid JSON request body' }, 400, origin, allowedOrigins);
    }
    if (typeof dairyCode !== 'string' || !/^[A-Za-z0-9-]{3,24}$/.test(dairyCode.trim())) {
      return response({ error: 'Enter a valid dairy code' }, 400, origin, allowedOrigins);
    }

    let upstream: Response;
    try {
      const baseUrl = new URL(env.SUPABASE_URL);
      if (baseUrl.protocol !== 'https:') throw new Error('Supabase URL must use HTTPS');
      upstream = await fetch(new URL('/rest/v1/rpc/lookup_dairy_code', baseUrl), {
        method: 'POST',
        headers: {
          apikey: env.SUPABASE_ANON_KEY,
          authorization: `Bearer ${env.SUPABASE_ANON_KEY}`,
          'content-type': 'application/json',
          accept: 'application/json',
        },
        body: JSON.stringify({ p_dairy_code: dairyCode.trim().toUpperCase() }),
        signal: AbortSignal.timeout(5000),
      });
    } catch {
      return response({ error: 'Dairy lookup is temporarily unavailable' }, 502, origin, allowedOrigins);
    }
    if (!upstream.ok) return response({ error: 'Dairy lookup is temporarily unavailable' }, 502, origin, allowedOrigins);

    let result: unknown;
    try {
      result = await upstream.json();
    } catch {
      return response({ error: 'Dairy lookup returned an invalid response' }, 502, origin, allowedOrigins);
    }
    const dairy = Array.isArray(result) && isDairyLookup(result[0]) ? result[0] : null;
    if (!dairy) return response({ error: 'Dairy code was not found' }, 404, origin, allowedOrigins);
    return response({ dairyId: dairy.dairy_id, dairyName: dairy.dairy_name }, 200, origin, allowedOrigins);
  },
};
