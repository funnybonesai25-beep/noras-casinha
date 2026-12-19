/**
 * Email alerts via Resend (https://resend.com) — plain REST, no extra packages.
 *
 * Settings (Vercel environment variables):
 *   RESEND_API_KEY  — from the Resend dashboard
 *   ALERT_EMAILS    — comma-separated recipients
 *   ALERT_FROM      — optional sender; defaults to Resend's shared test sender
 *
 * Each recipient gets a separate email, so one rejected address never blocks
 * the others. Failures are logged and reported, never thrown.
 */

export function emailConfigured() {
  return Boolean(process.env.RESEND_API_KEY) && alertRecipients().length > 0;
}

export function alertRecipients() {
  return (process.env.ALERT_EMAILS || "")
    .split(",")
    .map((e) => e.trim())
    .filter((e) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e));
}

export function escapeHtml(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

/** rows: [[label, value], ...] → simple, mobile-friendly HTML table. */
export function renderEmail({ heading, intro, rows = [], footer }) {
  const body = rows
    .filter(([, v]) => v !== undefined && v !== null && v !== "")
    .map(([k, v]) => `<tr><td style="padding:6px 12px 6px 0;color:#6b625b;white-space:nowrap;vertical-align:top">${escapeHtml(k)}</td><td style="padding:6px 0;color:#2b2623">${escapeHtml(v)}</td></tr>`)
    .join("");
  return `<!doctype html><html><body style="margin:0;background:#f7f3eb;font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif">
<div style="max-width:560px;margin:0 auto;padding:24px">
  <div style="font-size:13px;letter-spacing:.08em;text-transform:uppercase;color:#c26d43;font-weight:700">Nora's Casinha</div>
  <h1 style="font-size:22px;color:#2b2623;margin:6px 0 10px">${escapeHtml(heading)}</h1>
  ${intro ? `<p style="color:#4a423c;font-size:15px;line-height:1.5;margin:0 0 14px">${escapeHtml(intro)}</p>` : ""}
  ${body ? `<table style="border-collapse:collapse;font-size:15px;background:#fff;border-radius:12px;padding:12px;display:block">${body}</table>` : ""}
  ${footer ? `<p style="color:#8a8079;font-size:12px;margin-top:18px">${escapeHtml(footer)}</p>` : ""}
</div></body></html>`;
}

export async function sendEmail({ subject, html, text, replyTo }) {
  if (!emailConfigured()) return { sent: 0, skipped: "email not configured" };
  const from = process.env.ALERT_FROM || "Nora's Casinha <onboarding@resend.dev>";
  let sent = 0;
  const errors = [];
  for (const to of alertRecipients()) {
    try {
      const resp = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json" },
        body: JSON.stringify({ from, to: [to], subject, html, text, ...(replyTo ? { reply_to: replyTo } : {}) })
      });
      if (resp.ok) sent++;
      else errors.push(`${to}: HTTP ${resp.status} ${(await resp.text()).slice(0, 160)}`);
    } catch (e) {
      errors.push(`${to}: ${e.message}`);
    }
  }
  if (errors.length) console.warn("[email]", errors.join(" | "));
  return { sent, errors };
}
