-- SiliconScope AI — Application Role Correction
-- Migration: 003_grant_device_name_update.sql
--
-- Grants UPDATE (device_name) on the devices table to sscope_app.
--
-- Background: register.ts uses:
--
--   INSERT INTO devices (device_id, device_name, api_key_hash)
--   VALUES ($1, $2, $3)
--   ON CONFLICT (device_id) DO UPDATE SET
--     device_name = EXCLUDED.device_name,
--     api_key_hash = EXCLUDED.api_key_hash
--
-- PostgreSQL checks UPDATE privileges on all columns named in the DO UPDATE
-- SET clause at query-plan time, regardless of whether a conflict occurs at
-- runtime.  The existing grant covers only api_key_hash; device_name is not
-- covered.  This causes the registration query to fail under sscope_app even
-- on initial registration (no conflict row exists yet).
--
-- After this migration, sscope_app holds column-level UPDATE on:
--   device_name    (new)
--   api_key_hash   (existing, granted by 001_initial_schema.sql)
--
-- device_id is the primary key and intentionally excluded.
-- No table-wide UPDATE, DELETE, TRUNCATE, ownership, or elevated membership
-- is granted.
--
-- Run as sscope_migrations after 002_protect_content_fingerprint.sql.
-- No schema changes, no data migration, no risk to existing rows.

BEGIN;
GRANT UPDATE (device_name) ON devices TO sscope_app;
COMMIT;
