/**
 * Admin-only calendar link settings.
 *   GET  /api/ota-feeds → saved links + last sync report
 *   POST /api/ota-feeds → save links ({ airbnb_3bhk_url, ... }); { sync: true } also runs a sync
 */
import { db } from "../lib/supabase.js";
import { sessionEmail, sameOrigin } from "../lib/auth.js";
import { FEED_COLUMNS, ALLOWED_FEED_HOSTS } from "../lib/config.js";
import { runSync } from "../lib/sync.js";
import { processSyncAlerts } from "../lib/alerts.js";

export const config = { maxDuration: 60 };

function validateUrl(value) {
  if (!value) return null;
  let u;
  try { u = new URL(value); } catch { return "is not a valid link"; }
  if (u.protocol !== "https:") return "must start with https://";
  if (!ALLOWED_FEED_HOSTS.some((re) => re.test(u.hostname))) return "must be an Airbnb or Agoda calendar link";
  if (value.length > 600) return "is too long";
  return null;
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  const email = sessionEmail(req);
  if (!email) return res.status(401).json({ error: "Please sign in again." });

  try {
    if (req.method === "GET") {
      const cols = ["id", ...FEED_COLUMNS, "last_synced_at", "last_sync_status", "last_sync_count", "last_sync_report", "updated_by", "updated_at"];
      const rows = await db("GET", `ota_feed_settings?id=eq.1&select=${cols.join(",")}`);
      return res.status(200).json(rows?.[0] || {});
    }

    if (req.method === "POST") {
      if (!sameOrigin(req)) return res.status(403).json({ error: "Forbidden" });
      const body = req.body || {};
      const update = { id: 1, updated_by: email, updated_at: new Date().toISOString() };
      const errors = [];
      for (const col of FEED_COLUMNS) {
        if (!(col in body)) continue;
        const value = String(body[col] || "").trim();
        const problem = validateUrl(value);
        if (problem) errors.push(`${col.replace(/_url$/, "").replace(/_/g, " ")} ${problem}`);
        update[col] = value;
      }
      if (errors.length) return res.status(400).json({ error: "Please fix these links", details: errors });

      await db("POST", "ota_feed_settings?on_conflict=id", update, "resolution=merge-duplicates,return=minimal");

      let report = null;
      if (body.sync === true) {
        report = await runSync(db, { triggeredBy: email });
        try { await processSyncAlerts(db, report); } catch (e) { console.error("[sync alerts]", e); }
      }
      return res.status(200).json({ saved: true, report });
    }

    return res.status(405).json({ error: "Method not allowed" });
  } catch (err) {
    console.error("[ota-feeds]", err);
    return res.status(err.status || 500).json({ error: err.message });
  }
}
