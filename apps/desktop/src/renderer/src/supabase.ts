import { createDairySupabaseClient } from '@dairyflow/auth';

export const runtimeConfigured = Boolean(
  import.meta.env.VITE_SUPABASE_URL &&
    import.meta.env.VITE_SUPABASE_ANON_KEY &&
    import.meta.env.VITE_CLOUDFLARE_API_BASE_URL,
);

export const supabase = runtimeConfigured
  ? createDairySupabaseClient(
      import.meta.env.VITE_SUPABASE_URL,
      import.meta.env.VITE_SUPABASE_ANON_KEY,
      window.dairyFlow.secureStorage,
    )
  : null;
