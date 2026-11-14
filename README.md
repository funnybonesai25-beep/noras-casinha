# Nora's Casinha — Candolim, North Goa

> **A Little Home in Goa** · Direct Booking Lookbook + Smart Studio Portal + Multi-Channel OTA Calendar Sync + AI Concierge

## Architecture

```
                    Vercel (noracasinha.com)  ←  $0/month
                    ├── index.html           →  Public Guest Lookbook
                    ├── admin.html           →  Host Studio (3-Email Auth Gate)
                    ├── api/ical.js          →  RFC 5545 Outgoing iCal Feeds
                    └── api/inquiry.js       →  Direct Booking Lead Capture + AI Concierge

                    Supabase PostgreSQL       ←  $0/month  (ap-south-1 Mumbai)
                    ├── bookings             →  Reservation ledger
                    ├── calendar_days        →  Daily availability matrix (3 units)
                    ├── inquiries            →  Direct booking leads
                    └── admin_whitelist      →  3-email host security gate

                    n8n (Your Existing Instance)  ←  $0/month
                    └── 180s Cron Workflow    →  Polls Airbnb, Agoda & WandrTravel iCals
                                                 and upserts into Supabase via REST API
```

**Total monthly cost: $0.00**

## Property Configuration

| Tier | Unit | Capacity | Bays | Features |
|:-----|:-----|:---------|:-----|:---------|
| Full 3 BHK Floor | `full_3bhk` | Up to 9 guests | All 5 Bays | 3 AC Suites, 3 Balconies, 2 Kitchens, 3 Bathrooms |
| 2 BHK Main Wing | `wing_2bhk` | Up to 6 guests | Bays 1–3 | Forest Green + Terracotta Suites, Living Salon, Kitchen |
| 1 BHK Attached Wing | `wing_1bhk` | Up to 3 guests | Bays 4–5 | Mustard Yellow Suite, Rattan Swing Balcony, Kitchen |

## Calendar Sync Rules (Parent-Child Cascade)

- **Rule A**: Full 3 BHK booked → automatically blocks both child wings
- **Rule B**: 2 BHK wing booked → blocks parent (3 BHK), 1 BHK remains open
- **Rule C**: 1 BHK wing booked → blocks parent (3 BHK), 2 BHK remains open

## Folder Structure

```
├── index.html                     # Public guest lookbook (mobile-optimized)
├── admin.html                     # Host studio portal (30-slot gallery, smart tags)
├── api/
│   ├── ical.js                    # Vercel serverless — RFC 5545 outgoing feeds
│   └── inquiry.js                 # Vercel serverless — Lead capture + Gemini concierge
├── assets/
│   ├── images/                    # 17 curated 3:2 DSLR photographs
│   ├── logos/                     # logo_transparent.png, logo_dusk.png
│   └── qr/                        # whatsapp_qr.png (opens chat with +91 9475233731)
├── n8n/
│   └── noras_casinha_ota_sync.json # Importable n8n workflow (3-min OTA poll)
├── supabase/
│   └── schema.sql                 # Full database schema + triggers + RLS + whitelist
├── worker/                        # Optional Railway fallback (Python/FastAPI)
│   ├── main.py
│   ├── ical_sync.py
│   ├── concierge.py
│   └── requirements.txt
├── scripts/
│   ├── verify_and_align_photos.py # Photo guardrails (3:2 aspect, duplicates)
│   └── verify_production_health.py # Production endpoint health checker
├── tests/
│   └── test_ical_sync.py          # Calendar sync & parent-child rule unit tests
├── vercel.json                    # Vercel edge routing, caching & security headers
├── DEPLOYMENT_RUNBOOK.md          # Step-by-step production deployment guide
├── Dockerfile                     # Railway container (optional fallback)
└── Procfile                       # Railway process definition (optional fallback)
```

## Quick Start

See [DEPLOYMENT_RUNBOOK.md](DEPLOYMENT_RUNBOOK.md) for the complete step-by-step production guide.

## Running Tests

```bash
# Photo guardrails (requires Pillow)
pip install Pillow
python scripts/verify_and_align_photos.py

# Calendar sync & parent-child rule tests
python -m unittest tests/test_ical_sync.py

# Production health check (local)
python scripts/verify_production_health.py --mode static
```

## Admin Portal Access

Restricted to 3 whitelisted emails:
- `noracasinha@gmail.com` (Owner)
- `pratikable@gmail.com` (Admin)
- `superb.amrita@gmail.com` (Admin)

## Direct Booking Voucher

**Code**: `NORACASINHA10` — Flat 10% off for direct bookings via the lookbook or WhatsApp.
