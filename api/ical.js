/**
 * Nora's Casinha — Vercel Serverless RFC 5545 iCal Feed Generator
 * ===============================================================
 * Serves unified outgoing iCal feeds for Airbnb, Agoda, and WandrTravel
 * directly from Vercel Edge/Serverless ($0/month).
 *
 * URLs:
 *   - /ical/full_3bhk.ics -> Full 3 BHK Floor (Parent)
 *   - /ical/wing_2bhk.ics -> 2 BHK Main Wing (Child 1)
 *   - /ical/wing_1bhk.ics -> 1 BHK Attached Wing (Child 2)
 */

export default async function handler(req, res) {
  const { unit = "full_3bhk" } = req.query;
  const cleanUnit = unit.replace(".ics", "").toLowerCase().trim();

  const validUnits = {
    "full_3bhk": "Full 3 BHK Floor (Parent)",
    "wing_2bhk": "2 BHK Main Wing (Forest Green & Terracotta)",
    "wing_1bhk": "1 BHK Attached Wing (Mustard Yellow Suite)"
  };

  if (!validUnits[cleanUnit]) {
    return res.status(404).send(`Invalid unit: ${cleanUnit}. Must be one of: full_3bhk, wing_2bhk, wing_1bhk`);
  }

  const supabaseUrl = process.env.SUPABASE_URL;
  const supabaseKey = process.env.SUPABASE_KEY || process.env.SUPABASE_ANON_KEY;

  let blockedSpans = [];

  // Query Supabase daily calendar matrix if configured
  if (supabaseUrl && supabaseKey) {
    try {
      const endpoint = `${supabaseUrl.replace(/\/$/, "")}/rest/v1/calendar_days?unit=eq.${cleanUnit}&status=neq.available&select=day_date,status,blocked_reason&order=day_date.asc`;
      const response = await fetch(endpoint, {
        headers: {
          "apikey": supabaseKey,
          "Authorization": `Bearer ${supabaseKey}`
        }
      });

      if (response.ok) {
        const rows = await response.json();
        blockedSpans = groupContiguousDates(rows);
      } else {
        console.warn(`[iCal] Supabase query returned status ${response.status}`);
      }
    } catch (err) {
      console.error("[iCal] Error querying Supabase:", err);
    }
  }

  // Format RFC 5545 VCALENDAR
  const icsText = generateIcsFeed(cleanUnit, validUnits[cleanUnit], blockedSpans);

  res.setHeader("Content-Type", "text/calendar; charset=utf-8");
  res.setHeader("Content-Disposition", `inline; filename="${cleanUnit}.ics"`);
  res.setHeader("Cache-Control", "public, max-age=60, s-maxage=180");
  return res.status(200).send(icsText);
}

/**
 * Groups consecutive unavailable dates into single booking spans
 */
function groupContiguousDates(rows) {
  if (!rows || rows.length === 0) return [];

  const spans = [];
  let spanStart = null;
  let spanEnd = null;
  let spanReason = "";

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const currDate = new Date(row.day_date);

    if (!spanStart) {
      spanStart = currDate;
      spanEnd = currDate;
      spanReason = row.blocked_reason || "Reserved / Blocked";
    } else {
      const prevDate = new Date(spanEnd);
      prevDate.setDate(prevDate.getDate() + 1);

      if (prevDate.toISOString().slice(0, 10) === currDate.toISOString().slice(0, 10)) {
        spanEnd = currDate;
      } else {
        // Close span (end date in iCal is exclusive, so add 1 day)
        const exclusiveEnd = new Date(spanEnd);
        exclusiveEnd.setDate(exclusiveEnd.getDate() + 1);
        spans.push({
          start: spanStart.toISOString().slice(0, 10),
          end: exclusiveEnd.toISOString().slice(0, 10),
          summary: spanReason
        });
        spanStart = currDate;
        spanEnd = currDate;
        spanReason = row.blocked_reason || "Reserved / Blocked";
      }
    }
  }

  if (spanStart && spanEnd) {
    const exclusiveEnd = new Date(spanEnd);
    exclusiveEnd.setDate(exclusiveEnd.getDate() + 1);
    spans.push({
      start: spanStart.toISOString().slice(0, 10),
      end: exclusiveEnd.toISOString().slice(0, 10),
      summary: spanReason
    });
  }

  return spans;
}

/**
 * Generates RFC 5545 compliant VCALENDAR document
 */
function generateIcsFeed(unitKey, unitLabel, spans) {
  const now = new Date().toISOString().replace(/[-:]/g, "").slice(0, 15) + "Z";

  let lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Nora's Casinha Candolim//Calendar Sync Engine//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:Nora's Casinha — ${unitLabel}`,
    "X-WR-TIMEZONE:Asia/Kolkata"
  ];

  spans.forEach((span, idx) => {
    const dtstart = span.start.replace(/-/g, "");
    const dtend = span.end.replace(/-/g, "");
    const uid = `noras_casinha_${unitKey}_${dtstart}_${dtend}_${idx}@noracasinha.com`;

    lines.push(
      "BEGIN:VEVENT",
      `UID:${uid}`,
      `DTSTAMP:${now}`,
      `DTSTART;VALUE=DATE:${dtstart}`,
      `DTEND;VALUE=DATE:${dtend}`,
      `SUMMARY:Reserved — Nora's Casinha (${unitLabel})`,
      `DESCRIPTION:${span.summary || "Dates committed via direct booking or OTA channel."}`,
      "STATUS:CONFIRMED",
      "TRANSP:OPAQUE",
      "END:VEVENT"
    );
  });

  lines.push("END:VCALENDAR", "");
  return lines.join("\r\n");
}

