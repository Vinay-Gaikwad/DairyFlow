# Offline-first and synchronization design

## Local-first collection transaction

The local database is the working store for collection. Before returning success to the operator, a single SQLite transaction writes:

1. The collection with client-generated UUID, captured rate-chart version, decimal input/result strings, receipt label, device ID, actor context, and local timestamps.
2. Any related loan recovery transaction and audit draft required by the same operation.
3. An outbox operation with a stable idempotency key, canonical payload hash, attempt count, next retry time, and status.

Only after local commit does the UI show the receipt. Network state does not gate saving. A server acknowledgement changes sync metadata, not financial values. When a server validation or version conflict occurs, preserve the local row and mark it `CONFLICT` or `FAILED` with a safe user-facing reason; never silently discard or rebase a financial event.

## Local tables

Shared SQLite migrations define tenant-scoped mirrors for dairies/membership, customers, rate chart versions/entries, collections, periods/bills, payments, loans/loan transactions, drafts, and outbox. Mirrored rows include `local_id`, optional `server_id` (normally same UUID), `dairy_id`, `created_at`, `updated_at`, `version`, `sync_status`, `sync_attempts`, and `last_sync_error` where applicable. A database contains a single active tenant context; switching dairy locks the old context and never queries rows without the active tenant predicate.

Outbox columns: `operation_id UUID PRIMARY KEY`, `dairy_id`, `device_id`, `entity_type`, `entity_id`, `operation_type`, `schema_version`, canonical JSON payload, SHA-256 payload hash, `state`, `attempt_count`, `created_at`, `next_attempt_at`, `last_error_code`, `acked_at`. No access token or secret is stored in an outbox payload.

## Operation protocol

```mermaid
sequenceDiagram
  actor Operator
  participant UI
  participant SQLite
  participant Outbox
  participant Supabase
  Operator->>UI: Save collection
  UI->>UI: Validate and calculate with shared domain package
  UI->>SQLite: BEGIN; write collection + loan/audit + outbox; COMMIT
  SQLite-->>UI: local ID + receipt view model
  UI-->>Operator: Saved Offline / Saved
  Outbox->>Supabase: RPC(operation_id, payload, hash, session)
  Supabase->>Supabase: verify auth, membership, role, tenant FKs, hash/idempotency
  Supabase-->>Outbox: canonical ack or conflict
  Outbox->>SQLite: mark SYNCED / CONFLICT; persist ack metadata
```

The server RPC is idempotent: first request stores one operation and response; the same key and same hash returns the prior response; the same key with a different hash is rejected and audited. Unique `(dairy_id, operation_id)` and entity IDs provide a second duplicate barrier. Financial write RPCs execute inside one server transaction. Retries use bounded exponential backoff with jitter; auth refresh, app launch/resume, and connectivity restoration trigger queue processing. A per-dairy/device lease prevents overlapping local processors.

Voiding is an online-only manager/owner operation. `void_milk_collection` requires a reason, refuses collections in finalized bills, records the void audit event, inserts reversing loan-ledger entries for any collection recovery, reopens a loan automatically if that reversal restores its balance, and regenerates an affected draft bill snapshot. The client applies the acknowledged void and exact server-created loan reversal rows to SQLite in one transaction; a disconnected device cannot locally void a financial collection.

## Pull and conflict policy

Configuration/reference data (customers, active rate versions, settings) pulls by server `updated_at` plus stable ID cursor. Local edits carry the version they started from. Server updates with a changed base version become explicit configuration conflicts; no silent last-write-wins for customer/rate/payment/loan fields. Financial collection, payment, and loan ledger events are append-oriented. Corrections create explicit server-authorized adjustment/void events. Settlements snapshot included events and remain reproducible after later corrections.

Pull pagination orders by `(updated_at,id)` and persists the cursor only after the whole page commits locally. Deletions are tombstones (`archived_at`, `voided_at`, `revoked_at`) so offline clients can converge. Device revocation and membership removal are applied at next authenticated sync. A revoked device may retain local data for an auditable export but cannot sync further.

## Offline access and sensitive local state

After at least one successful online authentication, save only a device-bound authorization grant, user/dairy IDs, role snapshot, last online check, expiry, and required refresh credentials in OS secure storage. Never persist a password or OTP. App unlock can require a local PIN backed by platform secure key storage. Keep the device database encrypted in production where the native adapter supports SQLCipher; store its key in Keychain/Android Keystore/Windows DPAPI-backed storage. Logout or dairy switch closes the database and removes credentials; policy decides whether business rows remain locally available to another authorized dairy user on that device.

Offline authorization is bounded by a configured maximum duration and cached permissions. It permits previously authorized collection workflows only; role changes, user management, and other server-sensitive operations require reconnection. On reconnect, revalidate membership and device status before processing the outbox.

## Status model and user messaging

Record status: `LOCAL_ONLY`, `PENDING`, `SYNCING`, `SYNCED`, `CONFLICT`, `FAILED`. The global state is `ONLINE`, `OFFLINE`, `SYNCING`, or `SYNC_ISSUE`, calculated from connectivity and queue state. The desktop Sync Status page shows tenant-scoped pending, in-progress, retry, conflict, and synced counts plus the last successful sync time. “Sync now” processes the next 50 due records; background sync continues in bounded batches every 30 seconds and on reconnect. Conflict rows show their receipt, customer, amount, safe server reason, and a retry action that immediately queues the operation; if still connected, it attempts the next batch. Never show a network error as a failed local save. Safe messaging: “Saved on this device. It will sync automatically when the connection returns.”

## Drafts and navigation restoration

Collection form drafts are stored locally with updated time and tenant/user/device scope. Debounced autosave happens on field changes and app lifecycle backgrounding. On resume, restore the previous route and prompt to resume or discard a valid draft. Persist route identity and safe view filters, not ephemeral secrets. A finalized save clears its draft only after the local transaction commits.

## Recovery and diagnostics

Log operation ID, status transition, attempt count, duration, and redacted error category only. Avoid customer names, phone numbers, auth claims, full payloads, OTPs, and access tokens. A diagnostic export can include schema version, app/device version, pending operation IDs, and sanitized error codes. SQLite integrity checks and backup/export paths are documented separately. If storage is full or a transaction fails, do not claim success; preserve the form draft and report that the device could not persist the collection.
