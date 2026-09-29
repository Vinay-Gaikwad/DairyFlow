# DairyFlow implementation status

Last reviewed: 2026-09-29

This status describes the code in this repository. Passing a local build does not validate a live Supabase project, production security configuration, or physical printer behavior.

## Available now

- Supabase phone OTP sign-in with dairy-code lookup, tenant roles, device-bound encrypted local data, and a time-limited offline session grant.
- Windows desktop collection entry with decimal-safe rate and amount calculations, customer/rate-chart/loan mirrors, local receipt IDs, encrypted SQLite, saved drafts, persistent navigation, and an idempotent retry outbox.
- Desktop customer and versioned rate-chart management, collection history, receipt preview/print/PDF, and 10-day settlement generation, finalization, payment entry, A5 preview/print/PDF.
- Desktop loan accounts with audited creation, collection recovery, manual repayments, pause/resume/cancel, and ledger-derived balances.
- Desktop collection reports grouped by customer, date, shift, or milk type, with date/customer filters, offline cache fallback, CSV export, and print-to-PDF.
- Owner/manager payment reconciliation groups receipt payments by customer and payment mode, separates reversals, and exports server ledger totals; loan reconciliation balances opening amount, new principal, recoveries, adjustments, and closing amount from the full tenant ledger. Financial reconciliation is online-only because these ledgers are not mirrored locally.
- Owner settings for dairy identity, timezone, receipt footer, and standard or custom settlement periods; custom billing dates are overlap-checked by the server.
- Owner-managed dairy memberships with verified-phone access, role changes, suspension/restore, profile names, audit entries, and a last-active-owner guard.
- Windows printer selection for 2×2 receipts and A5 statements, encrypted per-device preferences, opt-in silent printing, and customer-free test prints.
- Offline stress coverage for 1,000 queued collections, bounded batch processing, deferred retry recovery, receipt uniqueness, and local dairy isolation; retry backoff remains within its configured cap.
- Desktop Sync Status page with tenant-scoped pending/retry/conflict/synced counts, last successful sync, manual batch sync, and an immediate retry action for reviewed conflicts.
- Desktop security review tightened packaged renderer trust and navigation, and migration `202609290007` restricts direct writes to audited financial RPCs. See `SECURITY_REVIEW.md` for scope and validation limits.
- Android Expo collection workflow with encrypted SQLite, cached customer and versioned rate-chart data, offline session restoration, persistent navigation, cached customer search, manager-only online customer/rate-chart creation, offline loan balance/ledger views with audited online creation, repayment, and status actions, queued collection sync, automatic retry on reconnect, and a Sync Status screen with queue counts, last acknowledgement, manual batch sync, and conflict retry.
- Android local collection receipts with 2×2 system printing/PDF sharing, plus a settlement page with tenant-scoped bill loading, statement generation, A5 system printing, and PDF sharing through the native share sheet. Settlements require a live server; payment ledgers are not cached offline.
- Shared schemas, business calculations, sync protocol, tests, and Supabase migrations for tenant access, audit records, collection sync, rate-chart publishing, settlements, and payments.
- Cloudflare Worker for rate-limited public dairy-code lookup.
- Windows installer configuration and CI definitions for type/lint/tests, Windows packaging, and Android native debug APK packaging.

## Still required for a production rollout

- Configure a real Supabase project, apply and validate every migration/RPC (including `202609290007`) against PostgreSQL, create the first dairy and owner membership, and exercise RLS using separate tenant accounts.
- Supply production Supabase and Cloudflare configuration. Configure OTP delivery, domains, backups, monitoring, and account recovery.
- Bluetooth ESC/POS requires a separate native adapter and hardware validation; verify Android print layout and share/save behavior on physical devices.
- Add device-level testing for Android SQLCipher, interrupted sync, concurrent settlements/payments, printer dimensions, accessibility, and recovery from local database loss.
- Sign the Windows installer and Android release bundle with owner-controlled release credentials. The local Windows installer is unsigned; the Android artifact from `assembleDebug` is a development build.

## Build and verification

From the repository root:

```powershell
pnpm install --frozen-lockfile
pnpm check
pnpm build
pnpm --filter @dairyflow/desktop package:win
```

Android native build (JDK 17 and Android SDK required):

```powershell
pnpm --filter @dairyflow\mobile exec expo prebuild --platform android --no-install
cd apps/mobile/android
./gradlew assembleDebug
```

The generated debug APK is at `apps/mobile/android/app/build/outputs/apk/debug/app-debug.apk`.

The local Windows native build was blocked by Ninja path-length failures in React Native C++ dependencies with Windows long paths disabled. CI targets `arm64-v8a` only because compiling every Android ABI exhausted the hosted runner's disk. The Linux CI APK build is the native APK verification path for this checkout.
