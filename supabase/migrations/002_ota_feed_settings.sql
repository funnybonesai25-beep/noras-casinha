-- ==============================================================================
-- MIGRATION 002: OTA FEED SETTINGS — Single-Row Config Table
-- ==============================================================================
-- Stores iCal feed URLs for all OTA platforms so n8n can dynamically read them
-- from Supabase instead of hardcoded environment variables.
-- ==============================================================================

CREATE TABLE IF NOT EXISTS ota_feed_settings (
  id                  INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  airbnb_3bhk_url     TEXT DEFAULT '',
  airbnb_2bhk_url     TEXT DEFAULT '',
  airbnb_1bhk_url     TEXT DEFAULT '',
  agoda_3bhk_url      TEXT DEFAULT '',
  wandrtravel_2bhk_url TEXT DEFAULT '',
  last_synced_at      TIMESTAMPTZ,
  last_sync_status    TEXT DEFAULT 'never_synced',
  last_sync_count     INTEGER DEFAULT 0,
  updated_by          TEXT,
  updated_at          TIMESTAMPTZ DEFAULT NOW()
);

-- Seed the initial config row
INSERT INTO ota_feed_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

-- Enable Row-Level Security
ALTER TABLE ota_feed_settings ENABLE ROW LEVEL SECURITY;

-- Only service_role can read or write (zero anon/public access)
CREATE POLICY "Service role full access on ota_feed_settings"
  ON ota_feed_settings FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);
