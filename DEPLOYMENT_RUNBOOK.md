# Nora's Casinha — Production Deployment Runbook

## Architecture Overview

You have two deployment paths. **Option A (100% $0/month forever)** is the recommended path because you already operate an n8n instance and can leverage Vercel's and Supabase's generous free tiers.

```
                          Option A: 100% $0/Month (Recommended)
                          ──────────────────────────────────────
                                ┌──────────────────────┐
                                │    GUEST AUDIENCE    │
                                └──────────┬───────────┘
                                           │
                                           ▼
      ┌────────────────────────────────────────────────────────────────────────┐
      │  Vercel Edge / Serverless (noracasinha.com) — $0/month                 │
      │  • /index.html       -> Public Lookbook                                │
      │  • /admin.html       -> Host Studio (3-Email Whitelisted Auth Gate)    │
      │  • /ical/:unit       -> api/ical.js RFC 5545 feed generator            │
      │  • /api/inquiry      -> Direct booking lead logger & Gemini Concierge  │
      └─────────────────────┬──────────────────────────▲───────────────────────┘
                            │                          │
                            ▼                          │
      ┌─────────────────────────────────────────┐      │
      │  Supabase PostgreSQL Free (ap-south-1)  │      │
      │  • calendar_days matrix                 │      │
      │  • bookings & inquiries                 │      │
      │  • Parent-Child Trigger Rules A, B, C   │      │
      └─────────────────────▲───────────────────┘      │
                            │                          │ (Upsert Bookings)
      ┌─────────────────────┴──────────────────────────┴───────────────────────┐
      │  Your Existing n8n Instance (180s Scheduled Cron) — $0/month           │
      │  • Schedule Trigger (every 3 minutes)                                  │
      │  • Fetches Airbnb, Agoda & WandrTravel iCals                           │
      │  • Parses RFC 5545 dates & upserts to Supabase REST API                │
      └────────────────────────────────────────────────────────────────────────┘
```

---

## 1. 100% $0/Month Deployment Guide (Vercel + Supabase + n8n)

### Step 1: Push Code to GitHub
Your repository is already linked to:
`https://github.com/funnybonesai25-beep/noras-casinha.git`

Ensure your latest commits are pushed:
```bash
git push origin main
```

### Step 2: Deploy to Vercel ($0/month)
1. Go to [vercel.com](https://vercel.com) and log in.
2. Click **Add New...** -> **Project**.
3. Import the `funnybonesai25-beep/noras-casinha` repository.
4. Keep the default settings (Framework Preset: *Other*, Root Directory: `./`).
5. In **Environment Variables**, add:
   - `SUPABASE_URL` = your Supabase project URL (e.g. `https://xxxx.supabase.co`)
   - `SUPABASE_KEY` = your Supabase `anon` or `service_role` key
   - `GEMINI_API_KEY` = your Google Gemini API key (optional, for concierge quotes)
6. Click **Deploy**.
7. In **Settings -> Domains**, add:
   - `noracasinha.com` (and `www.noracasinha.com`) -> points to root lookbook.
   - (Optional) `admin.noracasinha.com` -> rewrites automatically to `/admin.html`.

### Step 3: Run Database Migrations in Supabase ($0/month)
1. Open your [Supabase Dashboard](https://supabase.com).
2. Create a free project named `noras-casinha` (Region: `ap-south-1` Mumbai).
3. Navigate to **SQL Editor** -> **New Query**.
4. Copy and paste the entire contents of `supabase/schema.sql` and click **Run**:
   - Creates `calendar_days`, `bookings`, `inquiries`, and `admin_whitelist`.
   - Seeds the 3 authorized admin emails:
     - `noracasinha@gmail.com`
     - `pratikable@gmail.com`
     - `superb.amrita@gmail.com`
   - Installs PostgreSQL triggers enforcing **Rule A** (Parent blocks children), **Rule B** (Child 1 blocks parent), and **Rule C** (Child 2 blocks parent).
5. Copy your **Project URL** and **API Keys** from **Settings -> API**.

### Step 4: Import OTA Sync Workflow into Your n8n Instance ($0/month)
1. Open your self-hosted / existing n8n instance.
2. Go to **Workflows** -> click **Add Workflow** -> click the three dots (`...`) top right -> **Import from File**.
3. Select `n8n/noras_casinha_ota_sync.json` from this repository.
4. Open the node named **Set Environment Variables** (or set them in your n8n `.env` / credentials):
   - `SUPABASE_URL`: Your Supabase URL
   - `SUPABASE_KEY`: Your Supabase `service_role` secret
   - `AIRBNB_3BHK_ICAL_URL`: Your Airbnb iCal export URL
   - `AGODA_3BHK_ICAL_URL`: Your Agoda iCal export URL
   - `WANDRTRAVEL_2BHK_ICAL_URL`: Your WandrTravel iCal export URL
5. Click **Save** and switch the workflow status to **Active**.
6. That's it! Every 3 minutes, n8n polls Airbnb, Agoda, and WandrTravel and syncs reservations directly into Supabase.

### Step 5: Subscribe OTAs to Outgoing Vercel Feeds
Provide these iCal URLs to your OTA listing dashboards:
- **Full 3 BHK Floor**: `https://noracasinha.com/ical/full_3bhk.ics`
- **2 BHK Main Wing**: `https://noracasinha.com/ical/wing_2bhk.ics`
- **1 BHK Attached Wing**: `https://noracasinha.com/ical/wing_1bhk.ics`

---

## 2. Admin Studio Portal Security & Whitelist Verification

### Target URL
- Subdomain: `https://admin.noracasinha.com`
- Or Path: `https://noracasinha.com/studio` (or `/admin.html`)

### Security Gate
The admin portal is locked behind an authentication overlay (`#adminAuthOverlay`).
- **Whitelisted emails**:
  1. `noracasinha@gmail.com`
  2. `pratikable@gmail.com`
  3. `superb.amrita@gmail.com`
- **Host Security Passkey**: `norasgoa2026` (Master PIN: `2026`)
- Any other email address or incorrect passkey is blocked with an alert: `Access Denied: Email not whitelisted`.

### Dynamic 30-Slot Capacity & Smart Tagging
- Supports up to 30 active DSLR photographs.
- If inventory reaches 30/30, clicking "Add Photo" opens the **Slot Replacement Modal** allowing you to choose which existing photo to swap or remove.
- Includes automated smart attribute tagging (`🛏️ King Bed Suite`, `🌿 Private Balcony`, `📺 Smart TV 55"`, `🍳 Modular Kitchen`, etc.).

---

## 3. Alternative Option B: Railway Background Worker ($5/month)

If you ever prefer not to use your n8n instance, you can run the standalone Python worker on Railway:
1. Log into [Railway.app](https://railway.app).
2. Click **New Project** -> **Deploy from GitHub repo** (`noras-casinha`).
3. Set Environment Variables:
   - `PORT`: `8000`
   - `SUPABASE_URL`: Supabase URL
   - `SUPABASE_KEY`: Supabase Service Role Key
   - `ICAL_POLL_INTERVAL_SECONDS`: `180`
   - `AIRBNB_3BHK_ICAL_URL`, `AGODA_3BHK_ICAL_URL`, `WANDRTRAVEL_2BHK_ICAL_URL`
4. Attach domain `api.noracasinha.com`.

---

## 4. Pre-Deploy Verification Checks

Run the automated verification suite anytime:
```bash
# Verify static lookbook, admin portal, and QR code
python scripts/verify_production_health.py --mode static

# Run calendar synchronization & parent-child rule unit tests
python -m unittest tests/test_ical_sync.py

# Verify photo inventory aspect ratio and integrity
python scripts/verify_and_align_photos.py
```

---

## 5. OTA Calendar Sync — Admin Portal Setup

### New Environment Variables (Vercel)
Add these to your Vercel project **Settings → Environment Variables**:

| Variable | Required | Description |
|---|---|---|
| `ADMIN_PASSKEY` | ✅ Yes | Admin API authentication passkey (default: `norasgoa2026`) |
| `N8N_SYNC_WEBHOOK_URL` | Optional | n8n webhook URL for "Save & Sync Now" (e.g. `https://n8n.srv1210682.hstgr.cloud/webhook/trigger-ota-sync`) |
| `N8N_SYNC_SECRET` | Optional | Shared secret sent as `x-sync-secret` header to n8n webhook |

### Database Migration
Run this SQL in Supabase SQL Editor (or paste `supabase/migrations/002_ota_feed_settings.sql`):
```sql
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

CREATE POLICY "Service role full access on ota_feed_settings"
  ON ota_feed_settings FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);
```

### n8n Workflow Upgrade
1. In n8n, delete or deactivate the old "180s OTA Calendar Sync Engine" workflow.
2. Import the updated `n8n/noras_casinha_ota_sync.json`.
3. The new workflow:
   - Fetches iCal URLs dynamically from Supabase `ota_feed_settings` (no more hardcoded env vars for URLs)
   - Chains all 5 feeds sequentially (fixes parallel fan-in bug)
   - Supports both `scheduleTrigger` (every 3 min) AND instant `webhook` trigger
   - Writes sync telemetry back to `ota_feed_settings`
4. Set `SUPABASE_URL` and `SUPABASE_KEY` as n8n environment variables (Settings → Variables).
5. Activate the workflow.

### Admin Portal 5th Tab
Navigate to `/admin` or `/studio` and click the **📡 OTA Calendar Sync** tab to:
- Enter/update iCal URLs for all 5 feeds
- Click **Save Links Only** to persist URLs without triggering sync
- Click **Save & Sync Now** to persist URLs AND trigger the n8n webhook immediately
- View real-time sync status (last synced time, status, booking count)
