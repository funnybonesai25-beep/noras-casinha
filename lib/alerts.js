/**
 * Sync safety net: emails the hosts when a calendar has been failing for an
 * hour or more, and once more when it recovers. State lives in
 * ota_feed_settings.alert_state so alerts are sent once, not every 15 minutes.
 */
import { sendEmail, renderEmail } from "./email.js";

export const FAIL_ALERT_AFTER_MINUTES = 60;

/**
 * Pure function: given the previous state and a sync report, returns the new
 * state plus which feeds need a "failing" or "recovered" email.
 */
export function evaluateAlerts(prevState = {}, report, now = new Date()) {
  const state = {};
  const failing = [];
  const recovered = [];
  for (const [key, feed] of Object.entries(report?.feeds || {})) {
    const prev = prevState[key] || {};
    if (!feed.configured) continue;
    if (feed.ok) {
      if (prev.alerted) recovered.push({ key, label: feed.label, since: prev.failing_since });
      continue; // healthy feeds carry no state
    }
    const since = prev.failing_since || now.toISOString();
    const minutes = (now - new Date(since)) / 60000;
    const shouldAlert = !prev.alerted && minutes >= FAIL_ALERT_AFTER_MINUTES;
    state[key] = { failing_since: since, last_error: feed.error, alerted: Boolean(prev.alerted || shouldAlert) };
    if (shouldAlert) failing.push({ key, label: feed.label, since, error: feed.error });
  }
  return { state, failing, recovered };
}

function istTime(iso) {
  return new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" });
}

export async function processSyncAlerts(db, report) {
  if (!report || report.dry_run) return null;
  const [row] = (await db("GET", "ota_feed_settings?id=eq.1&select=alert_state")) || [{}];
  const { state, failing, recovered } = evaluateAlerts(row?.alert_state || {}, report);

  if (failing.length) {
    await sendEmail({
      subject: `⚠️ Calendar sync failing: ${failing.map((f) => f.label).join(", ")}`,
      html: renderEmail({
        heading: "A calendar has stopped syncing",
        intro: "The website can't read these calendars, so their bookings may not show on the site. Most often the calendar link was reset on Airbnb or Agoda — copy the export link again and paste it in Admin → Calendar Sync.",
        rows: failing.map((f) => [f.label, `${f.error} — failing since ${istTime(f.since)} IST`]),
        footer: "You'll get one more email when it's working again."
      }),
      text: failing.map((f) => `${f.label}: ${f.error} (since ${istTime(f.since)} IST)`).join("\n")
    });
  }
  if (recovered.length) {
    await sendEmail({
      subject: `✅ Calendar sync working again: ${recovered.map((f) => f.label).join(", ")}`,
      html: renderEmail({
        heading: "Calendar sync is working again",
        rows: recovered.map((f) => [f.label, f.since ? `Recovered (was failing since ${istTime(f.since)} IST)` : "Recovered"])
      }),
      text: recovered.map((f) => `${f.label}: working again`).join("\n")
    });
  }
  await db("PATCH", "ota_feed_settings?id=eq.1", { alert_state: state }, "return=minimal");
  return { failing: failing.length, recovered: recovered.length };
}
