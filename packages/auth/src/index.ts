import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import type { UserRole, UUID } from '@dairyflow/types';

export interface AsyncSecureStorage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}

export function createDairySupabaseClient(
  url: string,
  anonKey: string,
  storage: AsyncSecureStorage,
): SupabaseClient {
  return createClient(url, anonKey, {
    auth: {
      storage,
      autoRefreshToken: true,
      persistSession: true,
      detectSessionInUrl: false,
    },
  });
}

const dairyLookupResponse = z.object({ dairyId: z.uuid(), dairyName: z.string().min(1).max(120) });

export async function resolveDairyCode(
  workerBaseUrl: string,
  dairyCode: string,
  fetcher: typeof fetch = fetch,
): Promise<{ dairyId: UUID; dairyName: string }> {
  const code = dairyCode.trim().toUpperCase();
  if (!/^[A-Z0-9-]{3,24}$/.test(code)) throw new Error('Enter a valid dairy code');

  const baseUrl = new URL(workerBaseUrl);
  if (baseUrl.protocol !== 'https:' && baseUrl.hostname !== 'localhost') {
    throw new Error('Dairy lookup URL must use HTTPS');
  }
  const endpoint = new URL('/api/dairy/resolve', baseUrl);
  const result = await fetcher(endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({ dairyCode: code }),
    signal: AbortSignal.timeout(8000),
  });
  const body: unknown = await result.json().catch(() => null);
  if (!result.ok) {
    const message = body && typeof body === 'object' && 'error' in body && typeof body.error === 'string'
      ? body.error
      : 'Unable to verify this dairy code';
    throw new Error(message);
  }
  const parsed = dairyLookupResponse.safeParse(body);
  if (!parsed.success) throw new Error('Dairy lookup returned an invalid response');
  return parsed.data;
}

export async function requestPhoneOtp(client: SupabaseClient, phone: string): Promise<void> {
  const normalized = phone.trim();
  if (!/^\+[1-9]\d{7,14}$/.test(normalized)) {
    throw new Error('Enter a mobile number with country code, such as +919876543210');
  }
  const { error } = await client.auth.signInWithOtp({
    phone: normalized,
    options: { shouldCreateUser: true },
  });
  if (error) throw new Error(error.message);
}

export async function verifyOtpAndMembership(
  client: SupabaseClient,
  dairyId: UUID,
  phone: string,
  token: string,
): Promise<{ userId: UUID; role: UserRole; userName: string }> {
  const normalizedToken = token.replace(/\s/g, '');
  if (!/^\d{6,8}$/.test(normalizedToken)) throw new Error('Enter the verification code from SMS');
  const { data, error } = await client.auth.verifyOtp({
    phone: phone.trim(),
    token: normalizedToken,
    type: 'sms',
  });
  if (error || !data.user) throw new Error(error?.message ?? 'Unable to verify this code');

  const { data: membership, error: membershipError } = await client
    .from('dairy_users')
    .select('role, display_name')
    .eq('dairy_id', dairyId)
    .eq('user_id', data.user.id)
    .eq('active', true)
    .maybeSingle();
  if (membershipError || !membership) {
    await client.auth.signOut();
    throw new Error('Phone verified. Ask the dairy owner to grant this number access, then sign in again.');
  }
  const role = z.enum(['OWNER', 'MANAGER', 'OPERATOR']).parse(membership.role);
  return { userId: data.user.id, role, userName: membership.display_name ?? '' };
}

export async function getDairyMembership(
  client: SupabaseClient,
  dairyId: UUID,
  userId: UUID,
): Promise<UserRole | null> {
  const { data, error } = await client
    .from('dairy_users')
    .select('role')
    .eq('dairy_id', dairyId)
    .eq('user_id', userId)
    .eq('active', true)
    .maybeSingle();
  if (error || !data) return null;
  const parsed = z.enum(['OWNER', 'MANAGER', 'OPERATOR']).safeParse(data.role);
  return parsed.success ? parsed.data : null;
}
