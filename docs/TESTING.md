# Testing strategy

- Unit tests: rate lookup for FAT/SNF/matrix, decimal money totals, loan recovery caps, billing period boundaries, receipt IDs, payment reversal totals, loan opening-to-closing reconciliations, and sync retry/idempotency responses.
- Database tests: apply migrations to a disposable local Supabase instance; verify member access, cross-dairy denial, role write restrictions, immutable collection behavior, idempotent retry, mismatched-payload rejection, and loan recovery transactions. For collection voids, verify required reasons and manager/owner authorization, reject finalized bill items, preserve finalized snapshots, reverse each linked loan recovery once, reopen a repaid loan when needed, regenerate a draft bill without the voided event, and confirm rollback if any step fails.
- Integration tests: local SQLite collection save/outbox atomicity, reconnect sync, duplicate retry, and settlement snapshot generation.
- E2E tests: authenticate, create customer/chart/collection, save while offline, restart/resume, sync once, generate bill, record payment, and verify tenant isolation.

Tests that require Supabase, Android emulators, Windows printing, or external SMS are not considered passed until those services are configured and the run is recorded. Never substitute fake server data in a production client to make an integration flow appear successful.
