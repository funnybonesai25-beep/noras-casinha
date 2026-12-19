# Nora's Casinha — Candolim, North Goa

Direct-booking website for a 3 BHK flat that can also be let as a 2 BHK wing and a 1 BHK wing.

## How it works

```
Guests ──► public/index.html  (photos, live availability calendar, WhatsApp inquiry)
Hosts  ──► public/admin/      (sign-in, calendar links, sync status)

Vercel functions (api/)
  availability.js   public: unavailable nights per unit (dates only)
  inquiry.js        saves a direct inquiry (guest is sent on to WhatsApp)
  sync.js           reads Airbnb + Agoda calendars → Supabase (every 15 min via pg_cron)
  ota-feeds.js      admin: calendar links + last sync report
  admin-session.js  admin sign-in / sign-out (server-verified, HttpOnly cookie)
  ical.js           /ical/<unit>.ics outgoing availability (not used by any OTA today)

Supabase (Postgres) — only the server's secret key can read or write any table.
```

The site **only reads** Airbnb and Agoda calendars. Airbnb ↔ Agoda stay linked to each
other directly, and the host still blocks Airbnb by hand for WhatsApp bookings.

## Availability rules (lib/availability.js)

| Entry on…        | Reservation closes        | "Not available" block closes |
|------------------|---------------------------|------------------------------|
| Full 3 BHK       | 3 BHK + both wings        | 3 BHK only                   |
| 2 BHK or 1 BHK   | that wing + 3 BHK         | that wing only               |

Property-specific settings (units, feeds, allowed calendar hosts) live in `lib/config.js`.

## Setup

1. Run `supabase/migrations/002_*.sql` and `003_*.sql` (in order) in the Supabase SQL editor.
2. Set the Vercel environment variables listed in `.env.example`.
3. Schedule the sync in Supabase (see `supabase/migrations/004_schedule_sync.sql`).

## Tests

```bash
npm test
```
