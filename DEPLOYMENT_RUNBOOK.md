# Nora's Casinha — Production Deployment Runbook

## Overview
This runbook details how to deploy Nora's Casinha into production with strict separation between the public guest lookbook and the protected administrative studio portal.

```
                    ┌──────────────────────────────────────────────┐
                    │               GUEST AUDIENCE                 │
                    └──────────────────────┬───────────────────────┘
                                           │
                                           ▼
                  ┌──────────────────────────────────────────────────┐
                  │    Public Guest Lookbook (noracasinha.com)       │
                  │    • index.html + assets/                        │
                  │    • Zero administrative links or leaked code    │
                  │    • Direct WhatsApp quote conversions           │
                  └──────────────────────────────────────────────────┘

                                           ▲
                                           │ (Independent)
                                           ▼

                  ┌──────────────────────────────────────────────────┐
                  │    Admin Studio Portal (admin.noracasinha.com)   │
                  │    • admin.html (Protected behind Auth Gate)     │
                  │    • 3-Email Whitelist Restriction               │
                  │    • 30-Slot Inventory, 3:2 Cropper, Tag Engine  │
                  └────────────────────────┬─────────────────────────┘
                                           │
                                           ▼
                  ┌──────────────────────────────────────────────────┐
                  │    Railway Background Worker (api.noracasinha.com)│
                  │    • 180s iCal Polling Engine (Airbnb / Agoda)   │
                  │    • Parent-Child Cascades (Rules A, B, C)       │
                  │    • Supabase PostgreSQL (admin_whitelist RLS)  │
                  └──────────────────────────────────────────────────┘
```

---

## 1. Public Guest Lookbook Deployment

### Target URL
`https://noracasinha.com` and `https://www.noracasinha.com`

### Assets to Upload
- `index.html` (main entry point)
- `assets/images/` (17 master DSLR photographs in 3:2 aspect ratio)
- `assets/logos/` (`logo_transparent.png`, etc.)
- `assets/qr/` (`whatsapp_qr.png` verified with direct booking code)

### Deployment Options

#### Option A: Hostinger (Standard Web Hosting)
1. Log into your Hostinger control panel (hPanel).
2. Open **File Manager** -> navigate to `public_html/`.
3. Upload `index.html` and the `assets/` directory.
4. Ensure SSL (HTTPS) is activated under **Security** -> **SSL**.

#### Option B: Cloudflare Pages / Vercel (Recommended for Speed & Zero Hosting Cost)
1. Push your git repository to GitHub.
2. In Cloudflare Pages or Vercel, click **Create Project** -> connect your repository.
3. Build Settings:
   - Framework preset: `None` (Static HTML)
   - Root directory: `/`
   - Output directory: `/`
4. Set custom domain to `noracasinha.com`.

---

## 2. Admin Studio Portal Deployment

### Target URL
`https://admin.noracasinha.com` (or `https://studio.noracasinha.com`)

### Security Gate & Whitelist Configuration
The admin portal is locked behind an authentication overlay. Only the following 3 email addresses can authenticate:
1. `noracasinha@gmail.com` (Primary Property Owner)
2. `pratikable@gmail.com` (Administrator)
3. `superb.amrita@gmail.com` (Administrator)

**Default Host Security Passkey**: `norasgoa2026` (or Master PIN `2026`)

### Deployment Steps on Hostinger Subdomain
1. In Hostinger hPanel -> **Domains** -> **Subdomains**.
2. Create subdomain `admin` (pointing to `public_html/admin/`).
3. Inside `public_html/admin/`:
   - Copy `admin.html` and rename it to `index.html`.
   - Copy the `assets/` folder so images and branding load locally.
4. Activate SSL for `admin.noracasinha.com`.

---

## 3. Database Deployment (Supabase PostgreSQL)

1. Open your [Supabase Dashboard](https://supabase.com).
2. Create a new project named `noras-casinha` (choose `ap-south-1` Mumbai region for lowest latency to India).
3. Go to **SQL Editor** -> **New Query**.
4. Paste the full contents of `supabase/schema.sql` and run it:
   - Installs `uuid-ossp` and custom ENUMs (`unit_type`, `day_status`, `booking_source`).
   - Creates `bookings`, `calendar_days`, `inquiries`, and `admin_whitelist`.
   - Sets up Parent-Child synchronization triggers (Rules A, B, C).
   - Configures Row-Level Security (RLS) policies granting full access only to the 3 whitelisted admin emails.
5. In **Project Settings** -> **API**, copy:
   - `Project URL` (e.g. `https://xyzcompany.supabase.co`)
   - `service_role` Secret Key (used by Railway background worker).

---

## 4. Background iCal Worker Deployment (Railway)

### Target URL
`https://api.noracasinha.com` (or default `https://<app>.up.railway.app`)

### Deployment Steps
1. Log into [Railway.app](https://railway.app).
2. Click **New Project** -> **Deploy from GitHub repo**.
3. Select your repository. Railway automatically reads `Dockerfile` and `Procfile`.
4. Navigate to **Variables** and configure:

| Variable Name | Description | Example Value |
|---|---|---|
| `PORT` | Container Port | `8000` |
| `SUPABASE_URL` | Supabase Project URL | `https://your-id.supabase.co` |
| `SUPABASE_KEY` | Supabase Service Role Key | `eyJhbGciOi...` |
| `GEMINI_API_KEY` | Gemini Generative Language Key | `AIzaSy...` |
| `ICAL_POLL_INTERVAL_SECONDS` | Background Cron Polling Cycle | `180` |
| `AIRBNB_3BHK_ICAL_URL` | Airbnb iCal Export Feed | `https://www.airbnb.com/calendar/ical/...` |
| `AGODA_3BHK_ICAL_URL` | Agoda iCal Export Feed | `https://www.agoda.com/api/ical/...` |
| `WANDRTRAVEL_2BHK_ICAL_URL`| WandrTravel iCal Export Feed | `https://wandrtravel.com/ical/...` |

5. Under **Settings** -> **Networking**, generate a public Railway domain (e.g. `noras-casinha-worker.up.railway.app`) or attach custom domain `api.noracasinha.com`.

---

## 5. OTA Calendar Synchronization (Importing Outgoing Feeds)

To synchronize live bookings from your direct site to OTA channels:

1. **Airbnb Host Calendar** -> **Availability Settings** -> **Calendar Sync** -> **Import Calendar**:
   - For Full 3 BHK: `https://<railway-url>/ical/full_3bhk.ics`
   - For 2 BHK: `https://<railway-url>/ical/wing_2bhk.ics`
   - For 1 BHK: `https://<railway-url>/ical/wing_1bhk.ics`
2. **Agoda YCS** -> **Settings** -> **Calendar Sync**:
   - Provide the corresponding `.ics` feed URL.

---

## 6. Pre-Deploy Verification Checks

Always run the pre-deploy guardrail script before deploying fresh photo updates:
```bash
python scripts/verify_and_align_photos.py
```

Expected output:
```
CHECK 1 · Required slots: All 17 passed
CHECK 2 · Aspect ratio (3:2 ± 0.03): All 17 passed
CHECK 3 · SHA-256 exact duplicates: 0 duplicates
CHECK 4 · Perceptual near-duplicates: 0 conflicts
Summary: All 17 photos passed — safe to deploy.
```

To run worker unit tests:
```bash
python -m unittest tests/test_ical_sync.py
```
Expected output:
```
Ran 6 tests in 0.001s · OK
```

