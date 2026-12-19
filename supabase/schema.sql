-- ==============================================================================
-- HISTORICAL — the original schema. Do not re-run on its own: it re-creates open
-- access policies that migration 003 removed. Current state = this file + 002 + 003.
-- ==============================================================================
-- ==============================================================================
-- NORA'S CASINHA (CANDOLIM, NORTH GOA) — MASTER SUPABASE DATABASE SCHEMA
-- ==============================================================================
-- Architecture: 5-Bay Dual-Wing Linear Spine System
-- Units:
--   1. 'full_3bhk'  — Parent (up to 9 guests, interior door unlocked)
--   2. 'wing_2bhk'  — Child 1 (up to 6 guests, Bays 1-3, independent entrance)
--   3. 'wing_1bhk'  — Child 2 (up to 3 guests, Bays 4-5, independent entrance)
--
-- Calendar Synchronization Rules (Rules A, B, C):
--   Rule A: Parent Booked -> Block Both Children ('blocked_by_parent')
--   Rule B: Child 1 Booked -> Block Parent ('blocked_by_child_2bhk'), Child 2 Open
--   Rule C: Child 2 Booked -> Block Parent ('blocked_by_child_1bhk'), Child 1 Open
-- ==============================================================================

-- 1. EXTENSIONS & CUSTOM ENUMS
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

DO $$ BEGIN
  CREATE TYPE unit_type AS ENUM ('full_3bhk', 'wing_2bhk', 'wing_1bhk');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
  CREATE TYPE booking_source AS ENUM (
    'airbnb', 
    'agoda', 
    'wandrtravel', 
    'direct_whatsapp', 
    'direct_website', 
    'manual'
  );
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
  CREATE TYPE booking_status AS ENUM ('confirmed', 'tentative', 'cancelled');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
  CREATE TYPE day_status AS ENUM (
    'available',
    'booked',
    'blocked_by_parent',
    'blocked_by_child_2bhk',
    'blocked_by_child_1bhk',
    'manual_hold'
  );
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;

-- 2. MASTER BOOKINGS TABLE
CREATE TABLE IF NOT EXISTS bookings (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  unit            unit_type NOT NULL,
  check_in        DATE NOT NULL,
  check_out       DATE NOT NULL,
  guest_name      TEXT DEFAULT 'Guest',
  guest_phone     TEXT,
  guest_email     TEXT,
  source          booking_source NOT NULL DEFAULT 'direct_website',
  external_uid    TEXT, -- iCal UID to ensure idempotent upserts from Airbnb/Agoda
  voucher_code    TEXT,
  tariff_quote    NUMERIC(10, 2),
  status          booking_status NOT NULL DEFAULT 'confirmed',
  notes           TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT valid_date_range CHECK (check_out > check_in),
  CONSTRAINT unique_external_uid UNIQUE (external_uid)
);

CREATE INDEX IF NOT EXISTS idx_bookings_dates ON bookings (check_in, check_out);
CREATE INDEX IF NOT EXISTS idx_bookings_unit ON bookings (unit);

-- 3. CALENDAR DAYS TABLE (EXPANDED DAILY AVAILABILITY MATRIX)
CREATE TABLE IF NOT EXISTS calendar_days (
  unit            unit_type NOT NULL,
  day_date        DATE NOT NULL,
  status          day_status NOT NULL DEFAULT 'available',
  booking_id      UUID REFERENCES bookings(id) ON DELETE SET NULL,
  blocked_reason  TEXT,
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  PRIMARY KEY (unit, day_date)
);

CREATE INDEX IF NOT EXISTS idx_calendar_days_lookup ON calendar_days (unit, day_date, status);

-- 4. DIRECT INQUIRIES & LEAD CAPTURE TABLE
CREATE TABLE IF NOT EXISTS inquiries (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  guest_name          TEXT NOT NULL,
  guest_phone         TEXT NOT NULL,
  guest_email         TEXT,
  requested_unit      unit_type NOT NULL DEFAULT 'full_3bhk',
  check_in            DATE NOT NULL,
  check_out           DATE NOT NULL,
  num_guests          INT DEFAULT 2,
  voucher_code        TEXT DEFAULT 'NORACASINHA10',
  gemini_draft_quote  TEXT,
  approval_status     TEXT DEFAULT 'pending_host_tap', -- 'pending_host_tap', 'host_approved', 'dismissed'
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 5. DETERMINISTIC PARENT-CHILD SYNCHRONIZATION TRIGGER FUNCTION
CREATE OR REPLACE FUNCTION sync_calendar_on_booking_change()
RETURNS TRIGGER AS $$
DECLARE
  v_unit       unit_type;
  v_check_in   DATE;
  v_check_out  DATE;
  curr_date    DATE;
  
  -- Active booking flags for a specific day
  b_parent_id     UUID;
  b_child_2bhk_id UUID;
  b_child_1bhk_id UUID;
BEGIN
  -- Determine date bounds to re-evaluate
  IF TG_OP = 'DELETE' THEN
    v_unit := OLD.unit;
    v_check_in := OLD.check_in;
    v_check_out := OLD.check_out;
  ELSIF TG_OP = 'UPDATE' THEN
    v_unit := NEW.unit;
    v_check_in := LEAST(OLD.check_in, NEW.check_in);
    v_check_out := GREATEST(OLD.check_out, NEW.check_out);
  ELSE
    v_unit := NEW.unit;
    v_check_in := NEW.check_in;
    v_check_out := NEW.check_out;
  END IF;

  -- Loop through each date in [v_check_in, v_check_out)
  curr_date := v_check_in;
  WHILE curr_date < v_check_out LOOP

    -- Find any active confirmed booking for this specific day across all 3 units
    SELECT id INTO b_parent_id
    FROM bookings
    WHERE unit = 'full_3bhk'
      AND status = 'confirmed'
      AND check_in <= curr_date AND check_out > curr_date
    LIMIT 1;

    SELECT id INTO b_child_2bhk_id
    FROM bookings
    WHERE unit = 'wing_2bhk'
      AND status = 'confirmed'
      AND check_in <= curr_date AND check_out > curr_date
    LIMIT 1;

    SELECT id INTO b_child_1bhk_id
    FROM bookings
    WHERE unit = 'wing_1bhk'
      AND status = 'confirmed'
      AND check_in <= curr_date AND check_out > curr_date
    LIMIT 1;

    -- ─────────────────────────────────────────────────────────────────────────
    -- RULE A: PARENT (3 BHK) BOOKED -> BLOCK BOTH CHILDREN
    -- ─────────────────────────────────────────────────────────────────────────
    IF b_parent_id IS NOT NULL THEN
      -- Full 3 BHK is directly booked
      INSERT INTO calendar_days (unit, day_date, status, booking_id, blocked_reason, updated_at)
      VALUES ('full_3bhk', curr_date, 'booked', b_parent_id, 'Directly booked', NOW())
      ON CONFLICT (unit, day_date) DO UPDATE
      SET status = 'booked', booking_id = b_parent_id, blocked_reason = 'Directly booked', updated_at = NOW();

      -- 2 BHK Wing is blocked by parent
      INSERT INTO calendar_days (unit, day_date, status, booking_id, blocked_reason, updated_at)
      VALUES ('wing_2bhk', curr_date, 'blocked_by_parent', b_parent_id, 'Blocked because 3 BHK is reserved', NOW())
      ON CONFLICT (unit, day_date) DO UPDATE
      SET status = 'blocked_by_parent', booking_id = b_parent_id, blocked_reason = 'Blocked because 3 BHK is reserved', updated_at = NOW();

      -- 1 BHK Wing is blocked by parent
      INSERT INTO calendar_days (unit, day_date, status, booking_id, blocked_reason, updated_at)
      VALUES ('wing_1bhk', curr_date, 'blocked_by_parent', b_parent_id, 'Blocked because 3 BHK is reserved', NOW())
      ON CONFLICT (unit, day_date) DO UPDATE
      SET status = 'blocked_by_parent', booking_id = b_parent_id, blocked_reason = 'Blocked because 3 BHK is reserved', updated_at = NOW();

    -- ─────────────────────────────────────────────────────────────────────────
    -- RULE B & C: ONE OR BOTH CHILDREN BOOKED -> BLOCK PARENT
    -- ─────────────────────────────────────────────────────────────────────────
    ELSIF b_child_2bhk_id IS NOT NULL OR b_child_1bhk_id IS NOT NULL THEN
      -- Full 3 BHK is blocked by child
      DECLARE
        p_reason TEXT;
        p_status day_status;
      BEGIN
        IF b_child_2bhk_id IS NOT NULL AND b_child_1bhk_id IS NOT NULL THEN
          p_status := 'blocked_by_child_2bhk';
          p_reason := 'Blocked because both 2 BHK and 1 BHK wings are booked';
        ELSIF b_child_2bhk_id IS NOT NULL THEN
          p_status := 'blocked_by_child_2bhk';
          p_reason := 'Blocked because 2 BHK wing is booked';
        ELSE
          p_status := 'blocked_by_child_1bhk';
          p_reason := 'Blocked because 1 BHK wing is booked';
        END IF;

        INSERT INTO calendar_days (unit, day_date, status, booking_id, blocked_reason, updated_at)
        VALUES ('full_3bhk', curr_date, p_status, COALESCE(b_child_2bhk_id, b_child_1bhk_id), p_reason, NOW())
        ON CONFLICT (unit, day_date) DO UPDATE
        SET status = p_status, booking_id = COALESCE(b_child_2bhk_id, b_child_1bhk_id), blocked_reason = p_reason, updated_at = NOW();
      END;

      -- Update 2 BHK Wing
      IF b_child_2bhk_id IS NOT NULL THEN
        INSERT INTO calendar_days (unit, day_date, status, booking_id, blocked_reason, updated_at)
        VALUES ('wing_2bhk', curr_date, 'booked', b_child_2bhk_id, 'Directly booked', NOW())
        ON CONFLICT (unit, day_date) DO UPDATE
        SET status = 'booked', booking_id = b_child_2bhk_id, blocked_reason = 'Directly booked', updated_at = NOW();
      ELSE
        INSERT INTO calendar_days (unit, day_date, status, booking_id, blocked_reason, updated_at)
        VALUES ('wing_2bhk', curr_date, 'available', NULL, NULL, NOW())
        ON CONFLICT (unit, day_date) DO UPDATE
        SET status = 'available', booking_id = NULL, blocked_reason = NULL, updated_at = NOW();
      END IF;

      -- Update 1 BHK Wing
      IF b_child_1bhk_id IS NOT NULL THEN
        INSERT INTO calendar_days (unit, day_date, status, booking_id, blocked_reason, updated_at)
        VALUES ('wing_1bhk', curr_date, 'booked', b_child_1bhk_id, 'Directly booked', NOW())
        ON CONFLICT (unit, day_date) DO UPDATE
        SET status = 'booked', booking_id = b_child_1bhk_id, blocked_reason = 'Directly booked', updated_at = NOW();
      ELSE
        INSERT INTO calendar_days (unit, day_date, status, booking_id, blocked_reason, updated_at)
        VALUES ('wing_1bhk', curr_date, 'available', NULL, NULL, NOW())
        ON CONFLICT (unit, day_date) DO UPDATE
        SET status = 'available', booking_id = NULL, blocked_reason = NULL, updated_at = NOW();
      END IF;

    -- ─────────────────────────────────────────────────────────────────────────
    -- ALL UNITS AVAILABLE FOR THIS DAY
    -- ─────────────────────────────────────────────────────────────────────────
    ELSE
      INSERT INTO calendar_days (unit, day_date, status, booking_id, blocked_reason, updated_at)
      VALUES 
        ('full_3bhk', curr_date, 'available', NULL, NULL, NOW()),
        ('wing_2bhk', curr_date, 'available', NULL, NULL, NOW()),
        ('wing_1bhk', curr_date, 'available', NULL, NULL, NOW())
      ON CONFLICT (unit, day_date) DO UPDATE
      SET status = 'available', booking_id = NULL, blocked_reason = NULL, updated_at = NOW();
    END IF;

    curr_date := curr_date + INTERVAL '1 day';
  END LOOP;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- 6. ATTACH THE TRIGGER TO BOOKINGS TABLE
DROP TRIGGER IF EXISTS trg_sync_calendar_bookings ON bookings;
CREATE TRIGGER trg_sync_calendar_bookings
AFTER INSERT OR UPDATE OR DELETE ON bookings
FOR EACH ROW
EXECUTE FUNCTION sync_calendar_on_booking_change();

-- 7. ROW-LEVEL SECURITY (RLS) POLICIES
ALTER TABLE bookings ENABLE ROW LEVEL SECURITY;
ALTER TABLE calendar_days ENABLE ROW LEVEL SECURITY;
ALTER TABLE inquiries ENABLE ROW LEVEL SECURITY;

-- Anonymous public users can query availability to see open dates on the website lookbook
CREATE POLICY "Public read-only availability calendar"
ON calendar_days FOR SELECT
TO anon, authenticated
USING (true);

-- Anonymous users can submit inquiries with NORACASINHA10
CREATE POLICY "Public can insert inquiries"
ON inquiries FOR INSERT
TO anon, authenticated
WITH CHECK (true);

-- Only authenticated backend service workers can modify bookings and calendar
CREATE POLICY "Service worker full access on bookings"
ON bookings FOR ALL
TO service_role
USING (true)
WITH CHECK (true);

CREATE POLICY "Service worker full access on calendar_days"
ON calendar_days FOR ALL
TO service_role
USING (true)
WITH CHECK (true);

-- 8. HOST ADMINISTRATOR WHITELIST TABLE & RLS
CREATE TABLE IF NOT EXISTS admin_whitelist (
  email       TEXT PRIMARY KEY,
  role        TEXT NOT NULL DEFAULT 'admin',
  full_name   TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE admin_whitelist ENABLE ROW LEVEL SECURITY;

-- Insert the 3 authorized host administrator emails
INSERT INTO admin_whitelist (email, role, full_name) VALUES
  ('noracasinha@gmail.com', 'owner', 'Nora Casinha Primary Host'),
  ('pratikable@gmail.com', 'admin', 'Pratik Able'),
  ('superb.amrita@gmail.com', 'admin', 'Amrita')
ON CONFLICT (email) DO NOTHING;

-- Public can check if an email is whitelisted
CREATE POLICY "Public check admin whitelist"
ON admin_whitelist FOR SELECT
TO anon, authenticated
USING (true);

-- Whitelisted admins have full CRUD permissions on bookings and inquiries
CREATE POLICY "Whitelisted admin full access on bookings"
ON bookings FOR ALL
TO authenticated
USING (
  auth.jwt() ->> 'email' IN (SELECT email FROM admin_whitelist)
)
WITH CHECK (
  auth.jwt() ->> 'email' IN (SELECT email FROM admin_whitelist)
);

CREATE POLICY "Whitelisted admin full access on inquiries"
ON inquiries FOR ALL
TO authenticated
USING (
  auth.jwt() ->> 'email' IN (SELECT email FROM admin_whitelist)
)
WITH CHECK (
  auth.jwt() ->> 'email' IN (SELECT email FROM admin_whitelist)
);

-- 9. OTA FEED SETTINGS TABLE (Single-Row Config for n8n Dynamic URL Lookup)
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

INSERT INTO ota_feed_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

ALTER TABLE ota_feed_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Service role full access on ota_feed_settings" ON ota_feed_settings;
DROP POLICY IF EXISTS "Allow API access on ota_feed_settings" ON ota_feed_settings;

CREATE POLICY "Allow API access on ota_feed_settings"
  ON ota_feed_settings FOR ALL
  TO anon, authenticated, service_role
  USING (true)
  WITH CHECK (true);

