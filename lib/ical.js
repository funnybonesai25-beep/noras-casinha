/**
 * iCal (RFC 5545) parsing and generation — just the parts calendar feeds use.
 */

const BLOCK_PATTERN = /not available|unavailable|blocked|closed/i;

function toIsoDate(value) {
  // Accepts 20261224, 20261224T140000Z, 20261224T140000 → "2026-12-24"
  const m = /^(\d{4})(\d{2})(\d{2})/.exec(value || "");
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

function unescapeText(s) {
  return s.replace(/\\n/gi, " ").replace(/\\([,;\\])/g, "$1").trim();
}

/**
 * Classify an event: "reservation" (a real guest booking) or "block"
 * (dates closed by the host or mirrored from another calendar).
 * Airbnb uses SUMMARY "Reserved" vs "Airbnb (Not available)".
 */
export function classifyEvent(summary) {
  if (/^reserved$/i.test(summary || "")) return "reservation";
  return BLOCK_PATTERN.test(summary || "") ? "block" : "reservation";
}

/**
 * Returns { valid, events: [{ uid, start, end, summary, kind }] }.
 * `valid` is false if the text is not a calendar at all (e.g. an error page).
 */
export function parseIcs(text) {
  if (typeof text !== "string" || !/BEGIN:VCALENDAR/.test(text)) {
    return { valid: false, events: [] };
  }
  const unfolded = text.replace(/\r?\n[ \t]/g, "");
  const events = [];
  const blocks = unfolded.split(/BEGIN:VEVENT/).slice(1);

  for (const raw of blocks) {
    const block = raw.split(/END:VEVENT/)[0];
    let uid = null, start = null, end = null, summary = "", status = "";
    for (const line of block.split(/\r?\n/)) {
      const idx = line.indexOf(":");
      if (idx < 0) continue;
      const name = line.slice(0, idx).split(";")[0].toUpperCase();
      const value = line.slice(idx + 1).trim();
      if (name === "UID") uid = value;
      else if (name === "DTSTART") start = toIsoDate(value);
      else if (name === "DTEND") end = toIsoDate(value);
      else if (name === "SUMMARY") summary = unescapeText(value);
      else if (name === "STATUS") status = value.toUpperCase();
    }
    if (status === "CANCELLED") continue;
    if (!start) continue;
    if (!end) {
      // A single all-day event with no DTEND covers one night.
      const d = new Date(`${start}T00:00:00Z`);
      d.setUTCDate(d.getUTCDate() + 1);
      end = d.toISOString().slice(0, 10);
    }
    if (end <= start) continue;
    if (!uid) uid = `${start}_${end}_${summary}`;
    events.push({ uid, start, end, summary, kind: classifyEvent(summary) });
  }
  return { valid: true, events };
}

function icsDate(iso) {
  return iso.replace(/-/g, "");
}

function escapeText(s) {
  return String(s).replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
}

/** spans: [{ start, end }] with exclusive end dates. */
export function generateIcs({ calendarName, unitKey, spans, domain }) {
  const stamp = new Date().toISOString().replace(/[-:]/g, "").slice(0, 15) + "Z";
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Nora's Casinha//Availability//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${escapeText(calendarName)}`
  ];
  for (const span of spans) {
    lines.push(
      "BEGIN:VEVENT",
      `UID:${unitKey}-${icsDate(span.start)}-${icsDate(span.end)}@${domain}`,
      `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${icsDate(span.start)}`,
      `DTEND;VALUE=DATE:${icsDate(span.end)}`,
      "SUMMARY:Not available",
      "TRANSP:OPAQUE",
      "END:VEVENT"
    );
  }
  lines.push("END:VCALENDAR", "");
  return lines.join("\r\n");
}
