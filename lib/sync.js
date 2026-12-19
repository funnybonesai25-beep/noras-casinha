/**
 * Calendar sync: reads each Airbnb / Agoda calendar link and mirrors its events
 * into the `bookings` table. Read-only towards the OTAs.
 *
 * Safety rules:
 *  - A feed that fails to load (or returns something that is not a calendar)
 *    is skipped entirely: nothing is added or released for it.
 *  - Events that disappear from a feed are released (deleted from the mirror).
 *  - If a feed that had upcoming events suddenly returns none, the release is
 *    held for that run, in case the OTA served an empty calendar by mistake.
 *  - Direct / manual bookings are never touched (they have no feed_key).
 */
import { FEEDS } from "./config.js";
import { parseIcs } from "./ical.js";
import { todayIso } from "./availability.js";

const KEEP_PAST_DAYS = 30;

function addDays(iso, n) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

async function fetchFeed(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const resp = await fetch(url, {
      headers: { "User-Agent": "NorasCasinha-CalendarSync/2.0", Accept: "text/calendar, */*" },
      signal: controller.signal,
      redirect: "follow"
    });
    const text = await resp.text();
    if (!resp.ok) return { error: `HTTP ${resp.status}` };
    return { text };
  } catch (e) {
    return { error: e.name === "AbortError" ? "Timed out" : e.message };
  } finally {
    clearTimeout(timer);
  }
}

function inList(values) {
  // PostgREST in-list with quoted values
  return encodeURIComponent(`(${values.map((v) => `"${String(v).replace(/"/g, '\\"')}"`).join(",")})`);
}

/**
 * Runs one sync. `db` is the Supabase REST helper. `dryRun` parses feeds and
 * reports without writing anything.
 */
export async function runSync(db, { dryRun = false, triggeredBy = "schedule" } = {}) {
  const startedAt = new Date().toISOString();
  const today = todayIso();
  const keepFrom = addDays(today, -KEEP_PAST_DAYS);

  const [settings] = (await db("GET", "ota_feed_settings?id=eq.1&select=*")) || [{}];
  const report = { started_at: startedAt, triggered_by: triggeredBy, dry_run: dryRun, feeds: {} };
  let totalStored = 0;
  let anyError = false;

  // Fetch all configured feeds in parallel, then process them one by one.
  const fetches = await Promise.all(FEEDS.map(async (feed) => {
    const url = (settings?.[feed.column] || "").trim();
    return url ? fetchFeed(url) : null;
  }));

  for (const [i, feed] of FEEDS.entries()) {
    const fetched = fetches[i];
    const r = { label: feed.label, configured: Boolean(fetched) };
    report.feeds[feed.key] = r;
    if (!fetched) continue;

    if (fetched.error) {
      r.ok = false; r.error = fetched.error; anyError = true;
      continue;
    }
    const parsed = parseIcs(fetched.text);
    if (!parsed.valid) {
      r.ok = false; r.error = "Link did not return a calendar"; anyError = true;
      continue;
    }

    const events = parsed.events.filter((e) => e.end >= keepFrom);
    r.ok = true;
    r.events = events.length;
    r.reservations = events.filter((e) => e.kind === "reservation").length;
    r.blocks = events.length - r.reservations;
    r.summaries = [...new Set(events.map((e) => e.summary))].slice(0, 5);

    const rows = new Map();
    for (const e of events) {
      const external_uid = `${feed.key}:${e.uid}`;
      rows.set(external_uid, {
        external_uid,
        feed_key: feed.key,
        unit: feed.unit,
        source: feed.source,
        kind: e.kind,
        check_in: e.start,
        check_out: e.end,
        status: "confirmed",
        guest_name: `${feed.source === "airbnb" ? "Airbnb" : "Agoda"} ${e.kind === "reservation" ? "guest" : "block"}`,
        notes: e.summary.slice(0, 120),
        updated_at: startedAt
      });
    }

    if (dryRun) continue;

    if (rows.size > 0) {
      await db(
        "POST",
        "bookings?on_conflict=external_uid",
        [...rows.values()],
        "resolution=merge-duplicates,return=minimal"
      );
    }

    // Release events that are no longer in the feed.
    const existing = (await db(
      "GET",
      `bookings?select=external_uid&feed_key=eq.${feed.key}&check_out=gte.${today}`
    )) || [];
    const gone = existing.map((x) => x.external_uid).filter((uid) => !rows.has(uid));
    const upcomingNow = [...rows.values()].filter((x) => x.check_out >= today).length;

    if (gone.length && upcomingNow === 0 && existing.length >= 3) {
      r.release_held = `Feed returned no upcoming events; kept ${gone.length} existing`;
    } else if (gone.length) {
      for (let i = 0; i < gone.length; i += 100) {
        await db("DELETE", `bookings?feed_key=eq.${feed.key}&external_uid=in.${inList(gone.slice(i, i + 100))}`, undefined, "return=minimal");
      }
      r.released = gone.length;
    }
    totalStored += rows.size;
  }

  // Housekeeping: drop mirrored entries that ended long ago.
  if (!dryRun) {
    await db("DELETE", `bookings?feed_key=not.is.null&check_out=lt.${keepFrom}`, undefined, "return=minimal");
  }

  const configured = Object.values(report.feeds).filter((f) => f.configured);
  const status = configured.length === 0 ? "no_feeds" : anyError ? "partial" : "success";
  report.finished_at = new Date().toISOString();
  report.status = status;

  if (!dryRun) {
    await db("PATCH", "ota_feed_settings?id=eq.1", {
      last_synced_at: report.finished_at,
      last_sync_status: status,
      last_sync_count: totalStored,
      last_sync_report: report
    }, "return=minimal");
  }
  return report;
}
