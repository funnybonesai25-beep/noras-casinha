/**
 * GET /ical/<unit>.ics — outgoing availability calendar per unit (dates only).
 * Not pasted into any OTA today; kept for future use.
 */
import { db } from "../lib/supabase.js";
import { UNITS, PROPERTY } from "../lib/config.js";
import { blockedNights, loadBookings, toSpans } from "../lib/availability.js";
import { generateIcs } from "../lib/ical.js";

export default async function handler(req, res) {
  const unit = String(req.query?.unit || "").replace(/\.ics$/i, "").toLowerCase().trim();
  if (!UNITS[unit]) return res.status(404).send("Unknown calendar");

  try {
    const nights = blockedNights((await loadBookings(db)) || []);
    const ics = generateIcs({
      calendarName: `${PROPERTY.name} — ${UNITS[unit].label}`,
      unitKey: unit,
      spans: toSpans(nights[unit]),
      domain: PROPERTY.icalDomain
    });
    res.setHeader("Content-Type", "text/calendar; charset=utf-8");
    res.setHeader("Cache-Control", "public, max-age=60, s-maxage=300");
    return res.status(200).send(ics);
  } catch (err) {
    console.error("[ical]", err);
    // Never serve an empty calendar on error — that would look like "all free".
    res.setHeader("Cache-Control", "no-store");
    return res.status(503).send("Calendar temporarily unavailable");
  }
}
