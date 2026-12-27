# Cloudflare setup

DairyFlow uses one deployed Worker, `dairyflow-api`, with the selected Supabase project as its backend. The Worker validates and rate-limits public dairy-code lookups, calls the Supabase lookup RPC with a publishable key, and serves the shared packaged frontend at `/app/gayatri.html`. It does not proxy financial queries, hold a service-role key, or duplicate Supabase CRUD.

## Current deployment

- Worker URL: `https://dairyflow-api.vinayvikasgaikwad.workers.dev`
- Supabase project: `crdgcxiwnibetnhmxcff`
- Rate-limit binding: `DAIRY_CODE_LIMITER`

The Worker has the Supabase URL and publishable key configured as secrets. Its allowed origin is `null` for the packaged Electron `file://` renderer; Android requests do not normally send an Origin header. The endpoint was checked for both the Electron preflight and dairy-code lookup.

Windows 1.0.20 and Android 1.0.18 check the frontend URL above on launch. They validate and cache downloaded HTML, then use the bundled or last cached copy when the network is unavailable. Frontend updates reach these versions after the shared frontend is deployed to this Worker. Native changes to printer bridges still need an app installer release.

## Updating this Worker

Keep `cloudflare/worker/.env.production` local and out of Git. To supply secrets interactively, use `wrangler secret put SUPABASE_URL` and `wrangler secret put SUPABASE_ANON_KEY` from `cloudflare/worker`; secret changes deploy immediately. Then run `pnpm --filter @dairyflow/cloudflare-worker deploy` to rebuild the frontend asset and deploy this same Worker. Do not add a Wrangler environment or second Worker for this project.

Set `VITE_CLOUDFLARE_API_BASE_URL` and `EXPO_PUBLIC_CLOUDFLARE_API_BASE_URL` in the ignored desktop/mobile app environment files to the Worker URL above. The publishable key can be used by the Worker; a secret/service-role key is never needed.
