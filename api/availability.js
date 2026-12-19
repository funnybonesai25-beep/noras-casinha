/**
 * GET /api/availability — public. Returns only which nights are unavailable
 * per unit (no guest details), for the website calendar.
 */
import { db } from "../lib/supabase.js";
import { blockedNights, loadBookings, todayIso } from "../lib/availability.js";

export default async function handler(req, res) {
  if (req.method !== "GET") return res.status(405).json({ error: "Use GET" });
  try {
    const from = todayIso();
    const [bookings, settings] = await Promise.all([
      loadBookings(db, from),
      db("GET", "ota_feed_settings?id=eq.1&select=last_synced_at")
    ]);
    const nights = blockedNights(bookings || [], from);
    const units = Object.fromEntries(Object.entries(nights).map(([k, set]) => [k, [...set].sort()]));
    res.setHeader("Cache-Control", "public, max-age=60, s-maxage=120, stale-while-revalidate=600");
    return res.status(200).json({
      today: from,
      last_synced_at: settings?.[0]?.last_synced_at || null,
      units
    });
  } catch (err) {
    console.error("[availability]", err);
    res.setHeader("Cache-Control", "no-store");
    return res.status(err.status || 500).json({ error: "Availability is temporarily unavailable" });
  }
}
