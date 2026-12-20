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

The requested no-SMS sign-in uses the dairy code as the visible login ID to select a tenant and the registered mobile number as the password. Enable the Phone provider in this same project's Auth settings and keep phone confirmations disabled; no SMS provider is used by this password flow. For an Indian number, provision the Supabase Auth phone as `+91` plus the 10-digit number, and set its password to those 10 digits only. The app accepts the 10-digit number or its `+91` format and requires an active `dairy_users` membership for the selected dairy.

Each Auth account must be provisioned by a trusted project administrator with the user's phone and its 10-digit Indian mobile number as the password. Mark the phone confirmed on the Auth user record during that provisioning; membership grants only find confirmed phone accounts, and this administrative confirmation does not send an SMS. The initial `OWNER` membership must also be provisioned by the trusted administrator. Do not add public self-signup or an unauthenticated owner-claim endpoint. This credential choice is weak: anyone who knows a member's phone number can impersonate that member. Replace it with a private password per user before using the final backend for real financial data.

The public dairy lookup RPC returns only the active dairy's public ID and name. The Cloudflare Worker rate-limits this lookup. Private customer and financial data remain protected by authenticated membership checks and RLS.
