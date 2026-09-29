# Backup and recovery

Supabase Postgres is the server system of record. Configure project backups and point-in-time recovery according to the selected Supabase plan, and validate restores into a separate staging project on a schedule. A backup is not verified until a restore and tenant/RLS smoke check succeeds.

Administrative exports must be tenant-authorized, recorded in audit history, and generated through paginated server queries. CSV exports should include a header, ISO dates, explicit currency columns, and a generated timestamp. Do not include auth tokens or unrelated tenants. Local SQLite is a recoverable cache/outbox, not a substitute for a server backup; provide a sanitized diagnostic export for pending sync operations without credentials.
