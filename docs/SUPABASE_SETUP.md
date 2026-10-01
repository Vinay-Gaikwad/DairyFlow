# Supabase setup

DairyFlow uses the one Supabase project selected by the dairy owner as its final backend. Do not create or link a second project for this setup. The repository's `supabase/config.toml` is only the Supabase CLI's local tooling configuration; it does not create another hosted project.

## Current project

- Project URL: `https://crdgcxiwnibetnhmxcff.supabase.co`
- Project ref: `crdgcxiwnibetnhmxcff`
- Dairy: Vinay Dudh Dairy (विनय दूध डेअरी), code `9011`

The migrations have been applied to this linked project and `supabase db lint --linked` reported no schema errors. To apply a future migration to this same backend, run `npx supabase db push` from the repository root after reviewing the migration. Check the linked project ref before any schema change.

## Client configuration

Copy `.env.example` to the local environment files used by the apps and fill in the same project's URL, its publishable key (`sb_publishable_...`), and the deployed Cloudflare Worker URL. Real `.env` files are ignored by Git. Never put a Supabase secret/service-role key in either app or the Worker.

The Supabase publishable key may appear in the client bundle; authorization comes from the signed-in user and Postgres RLS. The dairy code only selects a tenant and is not proof of authorization.

## Sign-in status

Phone OTP delivery was intentionally deferred. Until an SMS provider is configured and OTP is enabled in this same Supabase project's Auth settings, phone login and first-owner access cannot be completed. After that is configured, authenticate the owner by OTP and add the `OWNER` membership through the authorized setup flow. Do not create an unauthenticated owner signup or bypass OTP by inserting an Auth user directly.

The public dairy lookup RPC returns only the active dairy's public ID and name. The Cloudflare Worker rate-limits this lookup. Private customer and financial data remain protected by authenticated membership checks and RLS.
