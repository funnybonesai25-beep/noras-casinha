/**
 * Admin authentication — checked on the server only.
 *
 * Login: email must be in ADMIN_EMAILS and the passkey must equal ADMIN_PASSKEY
 * (both Vercel environment variables; nothing is hard-coded). A successful login
 * sets a signed, HttpOnly cookie valid for 7 days. Changing ADMIN_PASSKEY signs
 * everyone out.
 */
import crypto from "node:crypto";

const COOKIE = "nc_admin";
const SESSION_SECONDS = 7 * 24 * 60 * 60;

function secretKey() {
  const pass = process.env.ADMIN_PASSKEY || "";
  const svc = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY || "";
  if (pass.length < 12 || !svc) return null;
  return crypto.createHash("sha256").update(`nc-session-v1|${pass}|${svc}`).digest();
}

export function adminEmails() {
  return (process.env.ADMIN_EMAILS || "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
}

export function authConfigured() {
  return Boolean(secretKey()) && adminEmails().length > 0;
}

export function safeEqual(a, b) {
  const ha = crypto.createHash("sha256").update(String(a)).digest();
  const hb = crypto.createHash("sha256").update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

function sign(payload, key) {
  return crypto.createHmac("sha256", key).update(payload).digest("base64url");
}

export function checkCredentials(email, passkey) {
  const e = String(email || "").trim().toLowerCase();
  const okEmail = adminEmails().includes(e);
  const okPass = safeEqual(String(passkey || ""), process.env.ADMIN_PASSKEY || "");
  return okEmail && okPass ? e : null;
}

export function createSessionCookie(email) {
  const key = secretKey();
  const exp = Math.floor(Date.now() / 1000) + SESSION_SECONDS;
  const payload = `${Buffer.from(email).toString("base64url")}.${exp}`;
  const value = `${payload}.${sign(payload, key)}`;
  return `${COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${SESSION_SECONDS}`;
}

export function clearSessionCookie() {
  return `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0`;
}

function readCookie(req, name) {
  const header = req.headers?.cookie || "";
  for (const part of header.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return v.join("=");
  }
  return null;
}

/** Returns the signed-in admin email, or null. */
export function sessionEmail(req) {
  const key = secretKey();
  const raw = readCookie(req, COOKIE);
  if (!key || !raw) return null;
  const parts = raw.split(".");
  if (parts.length !== 3) return null;
  const [emailB64, exp, sig] = parts;
  if (!safeEqual(sig, sign(`${emailB64}.${exp}`, key))) return null;
  if (Number(exp) < Date.now() / 1000) return null;
  const email = Buffer.from(emailB64, "base64url").toString();
  return adminEmails().includes(email) ? email : null;
}

/** Hash of the caller's IP (never stored raw), for rate limiting. */
export function clientFingerprint(req) {
  const ip = String(req.headers?.["x-forwarded-for"] || "").split(",")[0].trim() || "unknown";
  const salt = secretKey() || Buffer.from("nc");
  return crypto.createHmac("sha256", salt).update(ip).digest("hex").slice(0, 32);
}

/** Rejects requests from other sites for state-changing calls. */
export function sameOrigin(req) {
  const origin = req.headers?.origin;
  if (!origin) return true; // same-origin fetches from older browsers / server calls
  try {
    return new URL(origin).host === req.headers.host;
  } catch {
    return false;
  }
}
