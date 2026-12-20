# DairyFlow

DairyFlow is an offline-first dairy collection and settlement application. The repository is a pnpm/Turborepo monorepo for a Windows Electron client, an Android-first Expo client, shared TypeScript financial rules, Supabase migrations, and a small Cloudflare Worker.

## Requirements

- Node.js 22 or newer
- pnpm 11.19.0 (Corepack: `corepack enable`)
- Git
- For Supabase local development: Docker and the Supabase CLI
- For Android builds: Android Studio/SDK or an Expo EAS build environment
- For Windows installer builds: Windows; native SQLite dependencies are rebuilt for Electron during packaging

## Setup

```powershell
corepack enable
pnpm install
Copy-Item .env.example .env
```

Set `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, and the optional Cloudflare API base URL in `.env` for desktop development. Mobile uses the corresponding `EXPO_PUBLIC_` values. These client keys are publishable/anon keys; never add a Supabase service-role key to any client configuration.

## Commands

```powershell
pnpm dev             # start configured app development servers
pnpm build           # build all packages and apps
pnpm lint            # lint all packages and apps
pnpm typecheck       # strict TypeScript checks
pnpm test            # unit tests for shared business rules and sync protocol
pnpm check           # lint + typecheck + tests
```

Run the desktop app with `pnpm --filter @dairyflow/desktop dev` and the Android Expo app with `pnpm --filter @dairyflow/mobile dev`.

## Database

Migrations live in `supabase/migrations`. Review the tenant model and sync protocol in [the architecture](docs/ARCHITECTURE.md), [database proposal](docs/DATABASE.md), and [offline sync design](docs/OFFLINE_SYNC.md). Apply migrations to a development project before running authenticated flows. The first owner membership is provisioned through a trusted administrative process; it is not self-assigned by the app.

## Security

RLS is the authorization boundary for remote data. Every tenant row contains `dairy_id`; composite foreign keys prevent cross-dairy references. Electron renderer access is isolated behind a narrow preload API. Never commit `.env`, `.dev.vars`, signing credentials, access tokens, OTPs, or service-role secrets.

## Build status

The current implementation includes local-first Windows collection entry, customer and versioned rate-chart management, receipt history, desktop receipt print/PDF, 10-day or custom settlement generation and payment entry, audited customer loan creation/repayment/recovery, filtered collection reports, payment/reversal reconciliation, loan balance reconciliation, CSV export, owner-managed dairy settings and user roles, per-device Windows printer preferences and test prints, desktop and Android Sync Status screens, Android cached customer search and rate versions, manager-only customer, rate-chart and loan creation, audited loan repayments/status changes with local ledger balances, Android filtered dashboard and collection/payment/loan reports, owner settings and membership management, Android print-service tests, pageable receipt history with manager/owner audited voiding on both clients, server-sourced loan reversals, shared financial rules, offline operation queues, Android offline collection entry, 79 × 150 mm receipt print/PDF sharing, and A5 settlement printing/PDF sharing, Supabase migrations/RLS, and a Cloudflare dairy lookup Worker. Financial reconciliation and Android settlement screens require a server connection because payment and loan ledgers are not stored in the local cache. `pnpm check` and `pnpm build` validate the TypeScript workspaces; CI builds a Windows installer and a single-ABI Android debug APK (`arm64-v8a`) to fit runner disk limits.

This is not yet a production deployment. Complete before a live rollout: configure and apply migrations to a real Supabase project, provision the first dairy owner and credentials, validate the SQL RPCs through `202609290008` against PostgreSQL, test RLS with separate dairy accounts, test Android print output and cross-platform offline conflicts on real devices, and sign installers with your release credentials. See [implementation status](docs/IMPLEMENTATION_STATUS.md) for the current feature matrix and release checklist. Never put Supabase service-role or Cloudflare secrets in a client `.env`.
