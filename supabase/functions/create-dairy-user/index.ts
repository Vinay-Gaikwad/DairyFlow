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
  if (!authorization?.startsWith('Bearer ')) return json(401, { error: 'Sign in as a dairy owner first.' });

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY') || Deno.env.get('SUPABASE_PUBLISHABLE_KEY');
  if (!supabaseUrl || !serviceRoleKey || !anonKey) return json(500, { error: 'User management is not configured on the server.' });

  const caller = createClient(supabaseUrl, anonKey, { global: { headers: { Authorization: authorization } } });
  const admin = createClient(supabaseUrl, serviceRoleKey, { auth: { autoRefreshToken: false, persistSession: false } });
  const { data: authData, error: authError } = await caller.auth.getUser();
  if (authError || !authData.user) return json(401, { error: 'Your login session has expired. Sign in again.' });

  let body: { loginId?: string; password?: string; displayName?: string; mobile?: string };
  try { body = await request.json(); } catch { return json(400, { error: 'Invalid request.' }); }
  const loginId = body.loginId?.trim().toLowerCase() ?? '';
  const password = body.password ?? '';
  const displayName = body.displayName?.trim() || loginId;
  const mobile = body.mobile?.trim() || null;
  if (!/^[a-z0-9._-]{3,40}$/.test(loginId)) return json(400, { error: 'Use 3–40 letters, digits, dots, underscores, or hyphens for the user ID.' });
  if (password.length < 8) return json(400, { error: 'Use a password with at least 8 characters.' });
  if (displayName.length > 100 || (mobile && !/^\+?[0-9 ()-]{8,20}$/.test(mobile))) return json(400, { error: 'Check the name and mobile number.' });

  const { data: owners, error: ownerError } = await caller
    .from('dairy_users')
    .select('dairy_id')
    .eq('user_id', authData.user.id)
    .in('role', ['OWNER', 'MANAGER'])
    .eq('active', true)
    .limit(2);
  if (ownerError || !owners?.length) return json(403, { error: 'Only a dairy administrator can create user logins.' });
  if (owners.length !== 1) return json(409, { error: 'This login is linked to more than one dairy. Contact support.' });

  const dairyId = owners[0].dairy_id as string;
  const email = `${loginId}@users.gayatridairy.app`;
  const { data: created, error: createError } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { login_id: loginId, display_name: displayName, mobile },
  });
  if (createError || !created.user) return json(409, { error: createError?.message || 'This user ID is already in use.' });

  const { error: memberError } = await admin.from('dairy_users').insert({
    dairy_id: dairyId,
    user_id: created.user.id,
    role: 'OPERATOR',
    active: true,
    invited_by: authData.user.id,
  });
  if (memberError) {
    await admin.auth.admin.deleteUser(created.user.id);
    return json(500, { error: 'The login could not be linked to this dairy.' });
  }

  const { error: profileError } = await admin.from('dairy_login_profiles').upsert({
    dairy_id: dairyId,
    user_id: created.user.id,
    login_id: loginId,
    display_name: displayName,
  }, { onConflict: 'dairy_id,user_id' });
  if (profileError) {
    await admin.from('dairy_users').delete().eq('dairy_id', dairyId).eq('user_id', created.user.id);
    await admin.auth.admin.deleteUser(created.user.id);
    return json(500, { error: 'The login profile could not be saved.' });
  }

  return json(201, { loginId, displayName, role: 'OPERATOR' });
});
