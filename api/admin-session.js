/**
 * Admin session.
 *   GET    /api/admin-session → { email } if signed in, else 401
 *   POST   /api/admin-session → sign in with { email, passkey }
 *   DELETE /api/admin-session → sign out
 * Failed sign-ins are rate limited: 8 per 15 minutes per network.
 */
import { db } from "../lib/supabase.js";
import {
  authConfigured, checkCredentials, createSessionCookie, clearSessionCookie,
  sessionEmail, clientFingerprint, sameOrigin
} from "../lib/auth.js";

const WINDOW_MINUTES = 15;
const MAX_FAILURES = 8;

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");

  if (req.method === "GET") {
    const email = sessionEmail(req);
    return email ? res.status(200).json({ email }) : res.status(401).json({ error: "Not signed in" });
  }

  if (req.method === "DELETE") {
    res.setHeader("Set-Cookie", clearSessionCookie());
    return res.status(200).json({ ok: true });
  }

  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  if (!sameOrigin(req)) return res.status(403).json({ error: "Forbidden" });
  if (!authConfigured()) {
    return res.status(503).json({ error: "Sign-in is not set up yet (missing server settings)." });
  }

  const fp = clientFingerprint(req);
  try {
    const since = new Date(Date.now() - WINDOW_MINUTES * 60 * 1000).toISOString();
    const recent = await db("GET", `admin_login_attempts?select=id&fingerprint=eq.${fp}&success=eq.false&created_at=gte.${since}`);
    if ((recent || []).length >= MAX_FAILURES) {
      return res.status(429).json({ error: "Too many attempts. Try again in 15 minutes." });
    }

    const { email, passkey } = req.body || {};
    const ok = checkCredentials(email, passkey);
    await db("POST", "admin_login_attempts", { fingerprint: fp, success: Boolean(ok) }, "return=minimal");

    if (!ok) return res.status(401).json({ error: "Email or passkey is incorrect." });
    res.setHeader("Set-Cookie", createSessionCookie(ok));
    return res.status(200).json({ email: ok });
  } catch (err) {
    console.error("[admin-session]", err);
    return res.status(err.status || 500).json({ error: "Sign-in failed. Please try again." });
  }
}
