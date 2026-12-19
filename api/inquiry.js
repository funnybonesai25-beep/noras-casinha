/**
 * POST /api/inquiry — saves a direct-booking inquiry (the guest is then sent to WhatsApp
 * by the page itself). Validated, same-site only, and rate limited per network.
 */
import { db } from "../lib/supabase.js";
import { UNITS } from "../lib/config.js";
import { clientFingerprint, sameOrigin } from "../lib/auth.js";
import { todayIso } from "../lib/availability.js";

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const MAX_PER_HOUR = 6;

function clean(s, max) {
  return String(s ?? "").replace(/[\u0000-\u001f\u007f<>]/g, "").trim().slice(0, max);
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") return res.status(405).json({ error: "Use POST" });
  if (!sameOrigin(req)) return res.status(403).json({ error: "Forbidden" });

  const b = req.body || {};
  if (b.website) return res.status(200).json({ ok: true }); // honeypot: bots fill hidden fields

  const guest_name = clean(b.guest_name, 80);
  const guest_phone = clean(b.guest_phone, 24);
  const requested_unit = UNITS[b.requested_unit] ? b.requested_unit : null;
  const check_in = String(b.check_in || "");
  const check_out = String(b.check_out || "");
  const num_guests = Math.max(1, Math.min(12, parseInt(b.num_guests, 10) || 2));

  if (!guest_name || !requested_unit || !ISO.test(check_in) || !ISO.test(check_out) || check_out <= check_in || check_in < todayIso()) {
    return res.status(400).json({ error: "Please check your name and dates." });
  }

  try {
    const fp = clientFingerprint(req);
    const since = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    const recent = await db("GET", `inquiries?select=id&fingerprint=eq.${fp}&created_at=gte.${since}`);
    if ((recent || []).length >= MAX_PER_HOUR) return res.status(429).json({ error: "Too many requests" });

    await db("POST", "inquiries", {
      guest_name,
      guest_phone: guest_phone || "Not given",
      requested_unit,
      check_in,
      check_out,
      num_guests,
      voucher_code: clean(b.voucher_code, 24) || null,
      approval_status: "new",
      fingerprint: fp
    }, "return=minimal");

    return res.status(200).json({ ok: true });
  } catch (err) {
    console.error("[inquiry]", err);
    return res.status(err.status || 500).json({ error: "Could not save inquiry" });
  }
}
