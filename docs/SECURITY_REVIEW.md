# DairyFlow security review

Reviewed: 2026-09-29  
Scope: desktop Electron IPC and navigation, local outbox retry behavior, Supabase migration privileges, tenant-scoped local store operations, and collection void response handling on desktop and Android.

## Changes made

- Packaged Electron IPC now trusts only the exact renderer document path. The primary renderer also blocks navigation to any URL outside its trusted packaged file or configured development origin. Unit tests cover path-suffix lookalikes, unrelated files, origin mismatches, malformed URLs, and credential-bearing URLs.
- Financial mutation permissions are revoked from `PUBLIC`, `anon`, and `authenticated` for settlement periods, bills, bill items, payments, loans, loan transactions, and milk collections. Reads remain available to authenticated members; writes continue through security-definer RPCs that enforce business rules and record audit events. Migration `202609290008_void_collection_rpc.sql` adds the audited collection void path, reverses linked loan recovery transactions, refreshes draft statements, and rejects voids after settlement finalization.
- Desktop and Android require a synced local record, owner/manager role, online connection, and a bounded reason before requesting a void. Desktop validates the server response and tenant/collection relationship before sending server-created ledger snapshots through schema-validated IPC; local status, reversals, loan versions, and a local audit marker commit transactionally.
- Local stress coverage now creates 1,000 collections, verifies receipt and outbox uniqueness, drains bounded batches, defers a transient retry, and confirms the exact operation becomes due once its retry time arrives. A separate test verifies cross-dairy reference data is rejected.
- Retry delay is now bounded after jitter is applied, so the configured maximum backoff cannot be exceeded.
- The desktop Sync Status screen reads queue counts and conflict details through dairy-scoped local queries. Its retry action only reschedules an existing operation ID; server authorization still decides whether the collection can sync.

## Controls confirmed in source

- Electron windows use context isolation, disabled Node integration, sandboxing, and web security. IPC handlers validate their sender and parse caller input with schemas.
- Encrypted SQLite uses an OS-protected database key. Printer preferences are also encrypted using OS secure storage.
- Supabase migrations use row-level security for tenant reads and writes, security-definer functions with an empty `search_path`, and explicit execution grants for sensitive RPCs.
- Collection sync revalidates tenant membership, device authorization, customer and rate-chart state, financial calculations, and loan recovery on the server. Operation and collection idempotency records support safe retries.

## Authentication risk

- The owner requested the registered mobile number itself as the password to avoid SMS costs. A phone number is not a secret, so anyone who knows a member's number can attempt to impersonate that account. Tenant membership and role checks still apply, but they do not prove control of the phone. This mode is unsuitable for production financial records; use a private password per user or verified OTP before rollout.

## Validation and limits

- Local lint, TypeScript, automated tests, IPC schema checks, and server-response parser tests are run for this review. These validate application logic and migration text but do not execute PostgreSQL policies.
- Migrations through `202609290008` have not been applied to a live Supabase project. The repository has no configured production project or credentials, and a local PostgreSQL service is unavailable in this environment. Apply and test the full migration set with separate owner, manager, operator, and cross-tenant accounts before production use.
- No external penetration test or physical-device assessment was performed. Release signing, OTP delivery, recovery, monitoring, backups, Android SQLCipher behavior, and printer hardware still need rollout validation as listed in `IMPLEMENTATION_STATUS.md`.
