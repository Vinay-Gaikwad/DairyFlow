# Database proposal

This is the initial relational proposal for review during implementation. Supabase Postgres is authoritative for synchronized data; SQLite mirrors the operational subset plus local metadata. Every tenant-owned row has a `dairy_id`, including audit and ledger rows.

## ERD

```mermaid
erDiagram
  auth_users ||--o{ dairy_users : membership
  dairies ||--o{ dairy_users : has
  dairies ||--o{ devices : authorizes
  dairies ||--o{ customers : owns
  dairies ||--o{ rate_charts : configures
  rate_charts ||--o{ rate_chart_versions : versions
  rate_chart_versions ||--o{ rate_chart_entries : contains
  dairies ||--o{ milk_collections : records
  customers ||--o{ milk_collections : supplies
  rate_chart_versions ||--o{ milk_collections : prices
  devices ||--o{ milk_collections : captures
  dairies ||--o{ billing_periods : defines
  billing_periods ||--o{ settlement_bills : groups
  customers ||--o{ settlement_bills : receives
  settlement_bills ||--o{ settlement_bill_items : snapshots
  milk_collections ||--o| settlement_bill_items : references
  settlement_bills ||--o{ payments : paid_by
  customers ||--o{ loans : borrows
  loans ||--o{ loan_transactions : ledger
  milk_collections ||--o{ loan_transactions : recovers
  dairies ||--o{ audit_logs : records

  dairies { uuid id PK; text dairy_code UK; text name; text timezone; boolean active }
  dairy_users { uuid dairy_id PK,FK; uuid user_id PK,FK; text role; boolean active }
  devices { uuid id PK; uuid dairy_id FK; uuid registered_by; text platform; boolean revoked }
  customers { uuid id PK; uuid dairy_id FK; text customer_code; text name; text mobile; text milk_type; boolean active; int version }
  rate_charts { uuid id PK; uuid dairy_id FK; text name; text basis; text milk_type; boolean active }
  rate_chart_versions { uuid id PK; uuid dairy_id FK; uuid rate_chart_id FK; int version; timestamptz effective_at; jsonb limits }
  rate_chart_entries { uuid id PK; uuid dairy_id FK; uuid version_id FK; numeric fat; numeric snf; numeric rate }
  milk_collections { uuid id PK; uuid dairy_id FK; uuid customer_id FK; uuid rate_chart_version_id FK; uuid device_id FK; text receipt_number; date collection_date; text shift; numeric quantity_liters; numeric net_amount; timestamptz voided_at }
  billing_periods { uuid id PK; uuid dairy_id FK; date starts_on; date ends_on; int version }
  settlement_bills { uuid id PK; uuid dairy_id FK; uuid customer_id FK; uuid period_id FK; text bill_number; numeric total; text status; int version }
  settlement_bill_items { uuid id PK; uuid dairy_id FK; uuid bill_id FK; uuid collection_id FK; jsonb snapshot }
  payments { uuid id PK; uuid dairy_id FK; uuid bill_id FK; uuid customer_id FK; numeric amount; text mode; text reference; timestamptz paid_at; uuid idempotency_key UK }
  loans { uuid id PK; uuid dairy_id FK; uuid customer_id FK; text loan_code; timestamptz created_at; boolean active }
  loan_transactions { uuid id PK; uuid dairy_id FK; uuid loan_id FK; uuid collection_id FK; text kind; numeric amount; uuid idempotency_key UK }
  audit_logs { uuid id PK; uuid dairy_id FK; uuid actor_id; uuid device_id; text action; text entity_type; uuid entity_id; jsonb before_state; jsonb after_state }
```

The diagram omits several audit timestamps and composite key columns for readability. Every tenant relationship uses a composite foreign key such as `(dairy_id, customer_id) -> customers(dairy_id, id)`, backed by `UNIQUE(dairy_id, id)`. This makes cross-tenant references impossible even for privileged sync code.

## Tables and rules

| Table | Purpose and constraints |
|---|---|
| `dairies` | Tenant, globally unique normalized dairy code, display profile, `Asia/Kolkata` default timezone, active/archive state. |
| `dairy_users` | `(dairy_id,user_id)` membership, role enum `OWNER/MANAGER/OPERATOR`, active state, inviter and timestamps. No client-supplied role claims. |
| `devices` | Tenant-scoped installation UUID, platform, registration/revocation metadata, last seen. Device UUID is not an auth credential. |
| `customers` | Tenant-scoped code unique on `(dairy_id, customer_code)`, optional mobile/address, active/archive state, optimistic `version`. |
| `rate_charts` | Chart identity, milk type, basis `FAT/SNF/FAT_SNF`, status, creator. |
| `rate_chart_versions` | Immutable version number per chart, effective interval, FAT/SNF bounds/step, rounding policy, activation metadata. Editing creates a new version. |
| `rate_chart_entries` | Decimal FAT/SNF coordinates and decimal unit rate. Unique `(dairy_id, version_id, fat, snf)`; one axis may be null per basis. Validate complete matrix before activation. |
| `milk_collections` | Immutable financial event UUID; tenant/customer/device/actor; date/time/shift/type; decimal measurement and all money components; captured chart+version; idempotency key; correction/void metadata. Unique `(dairy_id,id)` and `(dairy_id,idempotency_key)`. Receipt label is unique per dairy and device prefix/sequence allocation scope. |
| `billing_periods` | Tenant date ranges and configuration version. Periods cannot overlap for finalized settlement generation. Default periods are 1–10, 11–20, 21–month end. |
| `settlement_bills` | One customer statement per tenant period; immutable calculation snapshot, totals and generation revision, with draft/finalized/void state. Unique `(dairy_id,period_id,customer_id,bill_number)`. |
| `settlement_bill_items` | Snapshot of each included collection and calculation, with composite FK to bill/collection. Finalized bill contents do not drift after future collection corrections. |
| `payments` | Append-oriented receipt/payment ledger with amount, mode, reference, actor, idempotency key, optional reversal link. Bill payment status is derived server-side from ledger total and bill total. |
| `loans` | Customer loan identity, principal terms, nullable due date, per-collection recovery rule, status/version. |
| `loan_transactions` | Append-only principal, manual payment, collection recovery, adjustment, cancellation/reversal events. Outstanding balance is derived from transactions; nonnegative recovery is enforced transactionally. |
| `audit_logs` | Tenant, actor, device, server timestamp, action/entity, before/after JSON with sensitive-field redaction. Append-only; never exposes auth tokens or OTP. |
| `sync_receipts` | Optional server-side idempotency receipt keyed by `(dairy_id, operation_id)`, request hash and result. Allows safe retry with payload-mismatch detection. |

Financial amounts use `numeric(14,2)` for INR totals and `numeric(10,4)` for rates/measurements as configured; application calculations use decimal arithmetic and a dairy rounding policy. Dates are Postgres `date`; event instants are `timestamptz`, displayed in the dairy timezone. No business rule depends on a floating-point sum.

## Collection voids

Migration `202609290008_void_collection_rpc.sql` revokes direct client insert/update/delete privileges on `milk_collections` while retaining authenticated reads. A manager or owner calls `void_milk_collection(dairy_id, collection_id, reason)`; the transaction locks the collection, rejects an already-voided record or an item in a finalized bill, records the void actor/time/reason through the collection audit trigger, appends an opposite-signed `REVERSAL` transaction for every linked `COLLECTION_RECOVERY`, reopens a completed loan when its balance becomes positive, and regenerates the affected draft bill. Finalized statement snapshots and their payment history remain unchanged. The RPC returns the exact server-created reversal rows and any changed loan status/version so the local cache can converge without inventing ledger events.

Both clients accept the void only after the RPC response matches the requested tenant and collection. Local collection status, server-sourced ledger rows, and a device audit marker are then written in one SQLite transaction. Voids are online-only; an unsynced/local-only collection cannot be voided.

## Tenant authorization and indexing

Enable RLS on every exposed tenant table. A private-schema authorization helper checks `(select auth.uid())` against an active `dairy_users` row; policies always bind row `dairy_id` to that membership and operation-specific role. Use pinned empty `search_path` in every `SECURITY DEFINER` helper and fully qualify referenced relations. Do not expose a privileged helper as a public API function. Security-invoker views (or explicitly equivalent policies) are required for reports.

Indexes include:

- `(dairy_id, customer_code)` unique; `(dairy_id, active, name)` and normalized mobile search.
- `(dairy_id, collection_date DESC, id)`; `(dairy_id, customer_id, collection_date DESC)`; `(dairy_id, receipt_number)` unique; `(dairy_id, sync/device fields)` as needed.
- `(dairy_id, chart_id, version)` unique; `(dairy_id, version_id, fat, snf)` unique.
- `(dairy_id, period_id, customer_id)` unique for bills and `(dairy_id, bill_id, paid_at)` for payment summaries.
- `(dairy_id, loan_id, created_at)` for ledger and `(dairy_id, customer_id, status)` for loan lookup.
- `(dairy_id, created_at DESC)` for audit history.

## Migration and transaction policy

Schema changes are ordered SQL files in `supabase/migrations`. Financial sync uses a Postgres RPC transaction that checks membership, validates tenant relationships, inserts the event and audit/ledger effects, and records the idempotency result atomically. The app does not use service-role access. Development fixtures belong under `supabase/seed` and are never production migration data.
