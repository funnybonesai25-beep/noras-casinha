/**
 * Turns stored bookings into blocked nights per unit, applying the flat's rules:
 *
 *  - A real reservation on the full flat closes both wings.
 *  - Anything on a wing (reservation or block) closes that wing and the full flat.
 *  - A block on the full flat closes only the full flat — on Airbnb it is often
 *    just the knock-on of a wing booking, and wings carry their own blocks.
 */
import { UNITS, UNIT_KEYS, HORIZON_DAYS } from "./config.js";

export function todayIso(timeZone = "Asia/Kolkata") {
  // en-CA formats as YYYY-MM-DD
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

function addDays(iso, n) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Units a booking closes. */
export function unitsClosedBy(booking) {
  const unit = UNITS[booking.unit];
  if (!unit) return [];
  if (unit.children) {
    return booking.kind === "block" ? [booking.unit] : [booking.unit, ...unit.children];
  }
  return [booking.unit, unit.parent];
}

/**
 * bookings: [{ unit, check_in, check_out, kind, status }]
 * Returns { full_3bhk: Set<"YYYY-MM-DD">, ... } for nights from `from` to the horizon.
 */
export function blockedNights(bookings, from = todayIso(), horizonDays = HORIZON_DAYS) {
  const until = addDays(from, horizonDays);
  const result = Object.fromEntries(UNIT_KEYS.map((k) => [k, new Set()]));
  for (const b of bookings) {
    if (b.status && b.status !== "confirmed") continue;
    const start = b.check_in > from ? b.check_in : from;
    const end = b.check_out < until ? b.check_out : until;
    if (start >= end) continue;
    const units = unitsClosedBy(b);
    for (let d = start; d < end; d = addDays(d, 1)) {
      for (const u of units) result[u].add(d);
    }
  }
  return result;
}

/** Set of nights → sorted [{ start, end }] spans with exclusive end. */
export function toSpans(nights) {
  const days = [...nights].sort();
  const spans = [];
  for (const d of days) {
    const last = spans[spans.length - 1];
    if (last && last.end === d) last.end = addDays(d, 1);
    else spans.push({ start: d, end: addDays(d, 1) });
  }
  return spans;
}

export async function loadBookings(db, from = todayIso()) {
  return db(
    "GET",
    `bookings?select=unit,check_in,check_out,kind,status&status=eq.confirmed&check_out=gt.${from}&order=check_in.asc`
  );
}
