# Supabase setup

1. Create a Supabase development project and keep production separate.
2. Copy the project URL and publishable/anon key to local `.env` values. Never put a service-role key into desktop/mobile configuration.
3. Link the Supabase CLI to the development project and apply `supabase/migrations` after reviewing the SQL: `supabase login`, `supabase link --project-ref <development-project-ref>`, then `supabase db push`. Run `supabase db lint --linked` where supported by the installed CLI, then exercise the RPCs with owner, manager, operator, and separate-tenant test accounts. The lookup and sync functions use no service-role access from clients.
4. Provision the first dairy and `OWNER` membership through a trusted, audited administrative path (Dashboard/SQL under an authorized administrator). Do not expose owner creation to unauthenticated signup. The user must sign in with Supabase phone OTP and then match the active membership for the selected dairy.
5. Configure SMS provider settings, delivery template, quotas, and phone-number policy in Supabase Auth. Test only with provider-approved development numbers before production.
6. Configure Supabase backups, point-in-time recovery as available on the selected plan, alerts, and separate staging/production credentials.

The initial migration grants the unauthenticated dairy lookup function only the public dairy ID/name response. The Cloudflare Worker adds per-IP throttling. Dairy code is a tenant selector, never proof of authorization; all private access still requires OTP authentication plus RLS membership.
