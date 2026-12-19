-- ==============================================================================
-- MIGRATION 003 — Calendar sync v2 (replaces n8n) + security lockdown
-- ==============================================================================

-- 1. Bookings: distinguish real reservations from blocks, and track which feed
--    each mirrored entry came from (direct/manual bookings have no feed_key).
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'reservation';
DO $$ BEGIN
  ALTER TABLE bookings ADD CONSTRAINT bookings_kind_check CHECK (kind IN ('reservation', 'block'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS feed_key TEXT;
CREATE INDEX IF NOT EXISTS idx_bookings_feed_key ON bookings (feed_key, check_out);
CREATE INDEX IF NOT EXISTS idx_bookings_active ON bookings (status, check_out);

-- Existing n8n rows: mark Airbnb "Not available" entries as blocks.
UPDATE bookings SET kind = 'block'
WHERE feed_key IS NULL AND notes ILIKE '%not available%';

-- 2. Calendar link settings: Agoda wings + per-feed sync report.
ALTER TABLE ota_feed_settings ADD COLUMN IF NOT EXISTS agoda_2bhk_url TEXT DEFAULT '';
ALTER TABLE ota_feed_settings ADD COLUMN IF NOT EXISTS agoda_1bhk_url TEXT DEFAULT '';
ALTER TABLE ota_feed_settings ADD COLUMN IF NOT EXISTS last_sync_report JSONB;

-- 3. Inquiries: anonymous rate-limit fingerprint (hashed, never a raw IP).
ALTER TABLE inquiries ADD COLUMN IF NOT EXISTS fingerprint TEXT;
CREATE INDEX IF NOT EXISTS idx_inquiries_fp ON inquiries (fingerprint, created_at);

-- 4. Admin sign-in attempts (for rate limiting).
CREATE TABLE IF NOT EXISTS admin_login_attempts (
  id          BIGSERIAL PRIMARY KEY,
  fingerprint TEXT NOT NULL,
  success     BOOLEAN NOT NULL DEFAULT FALSE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_login_attempts_fp ON admin_login_attempts (fingerprint, created_at);
ALTER TABLE admin_login_attempts ENABLE ROW LEVEL SECURITY;

-- 5. Availability is now computed by the API from bookings; the old per-day
--    trigger is no longer needed (it also had a mutable search_path warning).
DROP TRIGGER IF EXISTS trg_sync_calendar_bookings ON bookings;
DROP FUNCTION IF EXISTS sync_calendar_on_booking_change();

-- 6. Security: only the server (secret key) may read or write any table.
--    The website talks to the database exclusively through /api/* functions.
DROP POLICY IF EXISTS "Allow API access on ota_feed_settings" ON ota_feed_settings;
DROP POLICY IF EXISTS "Public check admin whitelist" ON admin_whitelist;
DROP POLICY IF EXISTS "Public can insert inquiries" ON inquiries;
DROP POLICY IF EXISTS "Public read-only availability calendar" ON calendar_days;
DROP POLICY IF EXISTS "Whitelisted admin full access on bookings" ON bookings;
DROP POLICY IF EXISTS "Whitelisted admin full access on inquiries" ON inquiries;

ALTER TABLE bookings ENABLE ROW LEVEL SECURITY;
ALTER TABLE calendar_days ENABLE ROW LEVEL SECURITY;
ALTER TABLE inquiries ENABLE ROW LEVEL SECURITY;
ALTER TABLE admin_whitelist ENABLE ROW LEVEL SECURITY;
ALTER TABLE ota_feed_settings ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON bookings, calendar_days, inquiries, admin_whitelist, ota_feed_settings, admin_login_attempts FROM anon, authenticated;
