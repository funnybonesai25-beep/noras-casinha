/**
 * POST /api/sync — runs one calendar sync.
 * Called every 15 minutes by Supabase (pg_cron) with `Authorization: Bearer <SYNC_SECRET>`,
 * or by a signed-in admin from the Studio ("Sync now"). Add ?dry=1 to test without writing.
 */
import { db } from "../lib/supabase.js";
import { runSync } from "../lib/sync.js";
import { processSyncAlerts } from "../lib/alerts.js";
import { safeEqual, sessionEmail, sameOrigin } from "../lib/auth.js";

export const config = { maxDuration: 60 };

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") return res.status(405).json({ error: "Use POST" });

  const secret = process.env.SYNC_SECRET || "";
  const bearer = String(req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  const byCron = secret.length >= 24 && bearer && safeEqual(bearer, secret);
  const admin = !byCron && sameOrigin(req) ? sessionEmail(req) : null;
  if (!byCron && !admin) return res.status(401).json({ error: "Unauthorized" });

  try {
    const report = await runSync(db, {
      dryRun: req.query?.dry === "1",
      triggeredBy: byCron ? "schedule" : admin
    });
    try {
      report.alerts = await processSyncAlerts(db, report);
    } catch (e) {
      console.error("[sync alerts]", e);
    }
    return res.status(200).json(report);
  } catch (err) {
    console.error("[sync]", err);
    return res.status(err.status || 500).json({ error: err.message });
  }
}
