import { createClient } from 'npm:@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function json(status: number, body: Record<string, unknown>) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'content-type': 'application/json' },
  });
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (request.method !== 'POST') return json(405, { error: 'Method not allowed' });

  const authorization = request.headers.get('Authorization');
  if (!authorization?.startsWith('Bearer ')) return json(401, { error: 'Sign in as a dairy administrator first.' });
  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY') || Deno.env.get('SUPABASE_PUBLISHABLE_KEY');
  if (!supabaseUrl || !serviceRoleKey || !anonKey) return json(500, { error: 'User management is not configured on the server.' });

  const caller = createClient(supabaseUrl, anonKey, { global: { headers: { Authorization: authorization } } });
  const admin = createClient(supabaseUrl, serviceRoleKey, { auth: { autoRefreshToken: false, persistSession: false } });
  const { data: authData, error: authError } = await caller.auth.getUser();
  if (authError || !authData.user) return json(401, { error: 'Your login session has expired. Sign in again.' });

  let body: { action?: string; userId?: string; loginId?: string; displayName?: string; password?: string };
  try { body = await request.json(); } catch { return json(400, { error: 'Invalid request.' }); }
  const action = body.action;
  const userId = body.userId?.trim() || '';
  if (!['update', 'delete'].includes(action || '') || !/^[0-9a-f-]{36}$/i.test(userId)) {
    return json(400, { error: 'Choose a valid user and action.' });
  }
  if (userId === authData.user.id) return json(400, { error: 'You cannot edit or remove the currently signed-in administrator.' });

  const { data: admins, error: adminError } = await caller
    .from('dairy_users')
    .select('dairy_id')
    .eq('user_id', authData.user.id)
    .in('role', ['OWNER', 'MANAGER'])
    .eq('active', true)
    .limit(2);
  if (adminError || !admins?.length) return json(403, { error: 'Only an active dairy administrator can manage users.' });
  if (admins.length !== 1) return json(409, { error: 'This login is linked to more than one dairy. Contact support.' });
  const dairyId = admins[0].dairy_id as string;

  const { data: membership, error: membershipError } = await admin.from('dairy_users')
    .select('role,active').eq('dairy_id', dairyId).eq('user_id', userId).maybeSingle();
  if (membershipError) return json(500, { error: 'Could not verify this dairy user.' });
  if (!membership || membership.role !== 'OPERATOR') return json(404, { error: 'This active user was not found.' });
  const { data: profile, error: profileError } = await admin.from('dairy_login_profiles')
    .select('user_id,login_id,display_name').eq('dairy_id', dairyId).eq('user_id', userId).maybeSingle();
  if (profileError || !profile) return json(404, { error: 'This user profile was not found.' });

  if (action === 'delete') {
    const { error } = await admin.from('dairy_users').update({ active: false })
      .eq('dairy_id', dairyId).eq('user_id', userId).eq('role', 'OPERATOR');
    if (error) return json(500, { error: 'The user login could not be removed.' });
    return json(200, { userId, loginId: profile.login_id, removed: true });
  }

  const loginId = body.loginId?.trim().toLowerCase() || '';
  const displayName = body.displayName?.trim() || '';
  const password = body.password || '';
  if (!/^[a-z0-9._-]{3,40}$/.test(loginId)) return json(400, { error: 'Use 3–40 letters, digits, dots, underscores, or hyphens for the user ID.' });
  if (!displayName || displayName.length > 100) return json(400, { error: 'Enter a valid user name.' });
  if (password && password.length < 8) return json(400, { error: 'Use a password with at least 8 characters.' });

  const { data: duplicate, error: duplicateError } = await admin.from('dairy_login_profiles')
    .select('user_id').eq('dairy_id', dairyId).eq('login_id', loginId).neq('user_id', userId).maybeSingle();
  if (duplicateError) return json(500, { error: 'Could not check whether this user ID is already used.' });
  if (duplicate) return json(409, { error: 'This user ID is already in use.' });

  const { data: targetAuth, error: targetAuthError } = await admin.auth.admin.getUserById(userId);
  if (targetAuthError || !targetAuth.user) return json(404, { error: 'This user login was not found.' });
  const update = {
    email: `${loginId}@users.gayatridairy.app`,
    email_confirm: true,
    user_metadata: { ...targetAuth.user.user_metadata, login_id: loginId, display_name: displayName },
    ...(password ? { password } : {}),
  };
  const { error: authUpdateError } = await admin.auth.admin.updateUserById(userId, update);
  if (authUpdateError) return json(409, { error: authUpdateError.message || 'The login account could not be updated.' });

  const { error: profileUpdateError } = await admin.from('dairy_login_profiles').update({ login_id: loginId, display_name: displayName })
    .eq('dairy_id', dairyId).eq('user_id', userId);
  if (profileUpdateError) return json(500, { error: 'The login was updated, but its dairy profile could not be refreshed.' });
  return json(200, { userId, loginId, displayName, updated: true });
});
