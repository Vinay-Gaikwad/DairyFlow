# Cloudflare setup

The Worker is intentionally narrow: it validates and rate-limits dairy-code lookups, then calls the Supabase lookup RPC with a publishable key. It does not proxy financial queries, hold a service-role key, or duplicate Supabase CRUD.

1. Install the repository dependencies and run the Worker locally with Wrangler.
2. Configure `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and allowed app origins as Worker environment/secrets. The anon key is publishable; a service-role key is never needed here.
3. Configure the `DAIRY_CODE_LIMITER` binding and deploy to a development Worker first.
4. Set `VITE_CLOUDFLARE_API_BASE_URL` / `EXPO_PUBLIC_CLOUDFLARE_API_BASE_URL` to the deployed Worker URL.
5. Configure production secrets and origins separately. Do not run `wrangler deploy` from CI until a production environment and approval gate are explicitly configured.
