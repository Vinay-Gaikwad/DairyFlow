# DairyFlow architecture

## Goals and decisions

DairyFlow is a tenant-isolated, offline-first milk collection and settlement system. Windows and Android use platform-specific shells over shared TypeScript domain rules, validation schemas, identifiers, and synchronization contracts. The architecture keeps money and financial events explicit, auditable, and reproducible.

Initial decisions:

- **Monorepo:** pnpm workspaces with Turborepo task orchestration.
- **Desktop:** Electron main/preload/renderer boundary, React + TypeScript + Vite. The renderer has no Node integration; context isolation and a narrow, schema-validated IPC API are mandatory.
- **Mobile:** Expo + React Native + TypeScript, Android first, Expo Router. Native capabilities remain behind adapters so an iOS target can be added without changing domain logic.
- **Remote system of record:** Supabase Postgres, Auth, RLS, migrations, and Storage only for files that need remote retention. Clients use the publishable/anon key and user session; no service-role credential is shipped to an app.
- **Local system of work:** SQLite on both clients. Each installed client has its own database and outbox. Tokens and database encryption keys belong in OS-backed secure storage; local database encryption is enabled in production builds where the platform adapter supports it.
- **Cloudflare:** a small Worker is reserved for rate-limited public dairy-code resolution and external/webhook operations that need a server boundary. Normal authenticated CRUD and sync use Supabase directly with RLS; the Worker is not a second data API or a service-role proxy.
- **Financial rules:** shared domain functions use decimal arithmetic; persisted amounts use PostgreSQL `numeric`, and immutable collection/payment/loan ledger identifiers are UUIDs. Rate version and computed inputs are captured with each collection.
- **Tenant boundary:** every tenant-owned row carries `dairy_id`; composite foreign keys prevent linking rows from different dairies. Database RLS is authoritative, with client permission checks used only to shape the UI.

## Runtime boundaries

```mermaid
flowchart LR
  subgraph desktop[Windows desktop]
    R[React renderer]
    P[Preload: narrow typed API]
    M[Electron main]
    L1[(SQLite)]
    R -->|validated IPC| P --> M --> L1
  end
  subgraph mobile[Android / future iOS]
    N[React Native UI]
    A[Native adapters]
    L2[(SQLite / SQLCipher)]
    N --> A --> L2
  end
  R --> D[Shared domain, validation, sync contracts]
  N --> D
  M --> S[Supabase Auth + Postgres + RLS]
  A --> S
  M -. only rate-limited public lookup / webhook boundary .-> W[Cloudflare Worker]
  W --> S
```

Desktop main process owns filesystem, SQLite, printer discovery, and secure storage. The renderer receives task-specific methods such as `collections.createDraft` and `collections.save`; it never receives arbitrary SQL, filesystem access, or Node APIs. All IPC arguments and results are parsed against shared Zod schemas. Mobile uses an equivalent repository interface over native SQLite, secure storage, connectivity, and print/share adapters.

## Domain and data flow

The principal domain aggregates are dairy membership, customer, rate chart/version, collection, billing period/settlement, payment, and loan ledger. Collections snapshot the selected chart version and all inputs/results needed to preserve historical calculations. Corrections use explicit edit/void events and audit entries; finalized settlements snapshot their line items and totals. Payments and loan transactions are separate ledger rows rather than mutable status/balance-only fields.

Collection save is a local-first transaction: validate the complete command; compute rate and amounts with shared decimal rules; choose a device-safe UUID/receipt label; write the collection, audit event, and outbox operation atomically; return the receipt preview immediately; and let sync run independently. A server acknowledgement updates only synchronization metadata. If the server rejects the write, the local financial record remains available and is shown as a sync issue for resolution.

## Authentication and authorization

Phone OTP is Supabase Auth. Dairy code selects a tenant context; it is not an authenticator or authorization claim. The user must have an active `dairy_users` membership for that dairy after OTP verification. A rate-limited Worker can resolve an active public dairy code to the display name; it returns no customer or financial data. All protected data paths enforce membership and role in Postgres RLS. Offline unlock is allowed only on a previously authorized device and uses an OS-protected local session grant, optional local PIN, and a configurable offline expiry. Offline access cannot add users, change roles, or bypass local device revocation when online again.

## Printing

Business logic produces typed receipt/statement view models. Platform-specific templates render HTML/PDF independently of application screens. Desktop printing goes through Electron's print APIs and selected system printer; Android uses system print/PDF share first, with Bluetooth thermal support isolated in an optional native adapter. Receipt width starts at 2 in and may use a configurable height if a selected printer cannot fit legible content in 2 × 2 in. Statements target A5 portrait. Printer capabilities are detected before exposing an action.

## Security and operational rules

- Keep `contextIsolation: true`, `nodeIntegration: false`, strict navigation/content-security policy, and a minimal preload surface.
- Validate IPC, API inputs, imports, and sync payloads; use parameterized SQL only.
- Enable RLS on every exposed tenant table. Use a private, fixed-search-path authorization helper and explicit least-privilege grants. Test both member and non-member access.
- Treat device IDs as identifiers, not credentials. Bind membership to `auth.uid()`; do not trust a client-supplied role or `dairy_id`.
- Do not log OTPs, tokens, phone numbers, full collection payloads, or secrets. Keep audit logs for financial and configuration changes.
- Configure retention, backup, recovery, and device revocation before production rollout.

## Implementation phases and gates

1. Foundation: workspace, strict TypeScript, app shells, shared packages, CI, docs.
2. Supabase schema: migrations, RLS, auth/membership, tenant isolation checks.
3. Local persistence and sync: SQLite adapters, outbox, idempotent server writes, connectivity and conflict states.
4. Customers and versioned rate charts.
5. Collection entry, receipt, history, and void/audit workflow.
6. Billing periods, settlement snapshots, and payments.
7. Loan ledger and collection recovery integration.
8. Dashboard, reports, settings, printers, and role permissions.
9. Offline/recovery/security acceptance flows; then desktop installer and Android builds.

Each phase leaves migrations and documentation alongside the implementation. External Supabase/Cloudflare credentials are supplied through local environment or deployment secrets; missing credentials must not prevent local development or schema work.

## Proposed monorepo layout

```text
apps/
  desktop/                 Electron main, preload, React renderer
  mobile/                  Expo / React Native app
packages/
  config/                  Shared lint, TypeScript, Tailwind configuration
  database/                Database types, migrations-facing adapters
  domain/                  Financial, rate, settlement, loan rules
  printing/                Typed templates and platform-neutral print models
  shared/                  Cross-platform contracts and common UI primitives
  sync-engine/             Outbox protocol, retry policy, conflict model
  types/                   Shared branded identifiers and domain types
  utils/                   Date, currency, locale, safe logging utilities
  validation/              Zod command and IPC/API schemas
supabase/
  migrations/              Ordered Postgres migrations and RLS
  functions/                Supabase Edge Functions only when needed
  seed/                     Development-only fixtures
cloudflare/worker/           Rate-limited public lookup / webhook boundary
docs/                        Architecture, database, offline sync, operations
```

