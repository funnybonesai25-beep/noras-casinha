/**
 * POST /api/inquiry — saves a direct inquiry and emails the hosts.
 * The page opens WhatsApp itself; this call never blocks that.
 *
 * Required: a name, and a phone number or an email (at least one).
 * Optional: unit, dates (or flexible), guests, message.
 * Recorded automatically: approximate city/region/country (from Vercel's
 * network location headers — no GPS), traffic source, and device type.
 */
import { db } from "../lib/supabase.js";
import { UNITS } from "../lib/config.js";
import { clientFingerprint, sameOrigin } from "../lib/auth.js";
import { todayIso, blockedNights, loadBookings } from "../lib/availability.js";
import { sendEmail, renderEmail } from "../lib/email.js";

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/;
const MAX_PER_HOUR = 6;

function clean(s, max) {
  return String(s ?? "").replace(/[\u0000-\u001f\u007f<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}

function header(req, name) {
  const v = req.headers?.[name];
  if (!v) return null;
  try { return decodeURIComponent(String(v)).slice(0, 80); } catch { return String(v).slice(0, 80); }
}

function niceDate(iso) {
  if (!iso) return "";
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

function whatsappLink(phone) {
  let digits = phone.replace(/\D/g, "");
  if (digits.length === 10) digits = `91${digits}`; // Indian mobile without country code
  return digits.length >= 10 ? `https://wa.me/${digits}` : null;
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") return res.status(405).json({ error: "Use POST" });
  if (!sameOrigin(req)) return res.status(403).json({ error: "Forbidden" });

  const b = req.body || {};
  if (b.website) return res.status(200).json({ ok: true }); // honeypot: bots fill hidden fields

  const guest_name = clean(b.guest_name, 80);
  const guest_phone = clean(b.guest_phone, 24);
  const guest_email = clean(b.guest_email, 120).toLowerCase();
  const requested_unit = UNITS[b.requested_unit] ? b.requested_unit : "full_3bhk";
  const check_in = ISO.test(b.check_in || "") ? b.check_in : null;
  const check_out = ISO.test(b.check_out || "") ? b.check_out : null;
  const num_guests = Math.max(1, Math.min(12, parseInt(b.num_guests, 10) || 2));
  const message = clean(b.message, 600) || null;

  const phoneDigits = guest_phone.replace(/\D/g, "");
  const hasPhone = phoneDigits.length >= 7 && phoneDigits.length <= 15;
  const hasEmail = EMAIL.test(guest_email);

  if (!guest_name) return res.status(400).json({ error: "Please tell us your name." });
  if (!hasPhone && !hasEmail) return res.status(400).json({ error: "Please add a phone number or an email so we can reply." });
  if ((check_in && !check_out) || (!check_in && check_out) || (check_in && (check_out <= check_in || check_in < todayIso()))) {
    return res.status(400).json({ error: "Please check your dates." });
  }

  try {
    const fp = clientFingerprint(req);
    const since = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    const recent = await db("GET", `inquiries?select=id&fingerprint=eq.${fp}&created_at=gte.${since}`);
    if ((recent || []).length >= MAX_PER_HOUR) return res.status(429).json({ error: "Too many requests" });

    // Do the chosen nights overlap anything already blocked? (informational for the host)
    let dates_look_booked = false;
    if (check_in) {
      const nights = blockedNights((await loadBookings(db)) || [])[requested_unit];
      for (let d = check_in; d < check_out; ) {
        if (nights.has(d)) { dates_look_booked = true; break; }
        const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + 1); d = x.toISOString().slice(0, 10);
      }
    }

    const row = {
      guest_name,
      guest_phone: hasPhone ? guest_phone : null,
      guest_email: hasEmail ? guest_email : null,
      requested_unit,
      check_in,
      check_out,
      dates_flexible: !check_in,
      dates_look_booked,
      num_guests,
      message,
      voucher_code: clean(b.voucher_code, 24) || null,
      approval_status: "new",
      fingerprint: fp,
      city: header(req, "x-vercel-ip-city"),
      region: header(req, "x-vercel-ip-country-region"),
      country: header(req, "x-vercel-ip-country"),
      source: clean(b.source, 120) || null,
      referrer: clean(b.referrer, 200) || null,
      device: /Mobi|Android|iPhone/i.test(req.headers?.["user-agent"] || "") ? "mobile" : "desktop"
    };

    const [saved] = (await db("POST", "inquiries", row, "return=representation")) || [{}];

    // Email the hosts (never blocks the guest; failures are only logged).
    let emailResult = { sent: 0 };
    try {
      const dates = check_in ? `${niceDate(check_in)} → ${niceDate(check_out)}` : "Flexible / not chosen";
      const location = [row.city, row.region, row.country].filter(Boolean).join(", ");
      const wa = hasPhone ? whatsappLink(guest_phone) : null;
      emailResult = await sendEmail({
        subject: `New inquiry: ${guest_name} · ${UNITS[requested_unit].label} · ${check_in ? niceDate(check_in) : "flexible dates"}`,
        replyTo: hasEmail ? guest_email : undefined,
        html: renderEmail({
          heading: `New inquiry from ${guest_name}`,
          intro: dates_look_booked
            ? "Heads up: some of these nights show as booked on your calendars — they may still be sellable if it's one of your own holds."
            : "They may also have messaged you on WhatsApp.",
          rows: [
            ["Name", guest_name],
            ["Phone", row.guest_phone],
            ["WhatsApp", wa],
            ["Email", row.guest_email],
            ["Unit", UNITS[requested_unit].label],
            ["Dates", dates],
            ["Guests", String(num_guests)],
            ["Message", message],
            ["Approx. location", location || "Unknown"],
            ["Came from", row.source || row.referrer || "Direct visit"],
            ["Device", row.device]
          ],
          footer: "Location is approximate, based on the visitor's internet connection."
        }),
        text: `New inquiry from ${guest_name}\nPhone: ${row.guest_phone || "-"}\nEmail: ${row.guest_email || "-"}\nUnit: ${UNITS[requested_unit].label}\nDates: ${dates}\nGuests: ${num_guests}\nMessage: ${message || "-"}\nLocation: ${location || "-"}`
      });
      if (emailResult.sent > 0 && saved?.id) {
        await db("PATCH", `inquiries?id=eq.${saved.id}`, { email_sent: true }, "return=minimal");
      }
    } catch (e) {
      console.error("[inquiry email]", e);
    }

    return res.status(200).json({ ok: true, dates_look_booked });
  } catch (err) {
    console.error("[inquiry]", err);
    return res.status(err.status || 500).json({ error: "Could not save inquiry" });
  }
}
