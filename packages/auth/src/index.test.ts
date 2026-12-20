import { describe, expect, it } from 'vitest';
import { resolveDairyCode } from './index.js';

describe('resolveDairyCode', () => {
  it('normalizes the code and validates the returned dairy identity', async () => {
    const response = new Response(JSON.stringify({
      dairyId: '00000000-0000-4000-8000-000000000001',
      dairyName: 'Demo Dairy',
    }), { status: 200 });
    const fetcher = async (_input: RequestInfo | URL, init?: RequestInit) => {
      expect(init?.body).toBe(JSON.stringify({ dairyCode: 'DAIRY-1' }));
      return response;
    };
    await expect(resolveDairyCode('https://worker.example', ' dairy-1 ', fetcher)).resolves.toEqual({
      dairyId: '00000000-0000-4000-8000-000000000001',
      dairyName: 'Demo Dairy',
    });
  });

  it('accepts a numeric dairy code and uses a portable abort signal', async () => {
    const response = new Response(JSON.stringify({
      dairyId: '00000000-0000-4000-8000-000000000001',
      dairyName: 'Vinay Dudh Dairy',
    }), { status: 200 });
    const fetcher = async (_input: RequestInfo | URL, init?: RequestInit) => {
      expect(init?.body).toBe(JSON.stringify({ dairyCode: '9011' }));
      expect(init?.signal).toBeInstanceOf(AbortSignal);
      return response;
    };

    await expect(resolveDairyCode('https://worker.example', '9011', fetcher)).resolves.toEqual({
      dairyId: '00000000-0000-4000-8000-000000000001',
      dairyName: 'Vinay Dudh Dairy',
    });
  });
});
