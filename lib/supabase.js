/**
 * Minimal Supabase REST client using the server-side secret key.
 * Never import this from browser code.
 */

export function supabaseConfig() {
  const url = (process.env.SUPABASE_URL || "").replace(/\/$/, "");
  const key =
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_SECRET_KEY ||
    "";
  if (!url || !key) {
    const err = new Error("Server is missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY");
    err.status = 503;
    throw err;
  }
  return { url, key };
}

function headersFor(key, extra = {}) {
  const h = { apikey: key, "Content-Type": "application/json", ...extra };
  // New-style secret keys (sb_secret_...) are not JWTs: send them only as apikey.
  if (!key.startsWith("sb_")) h.Authorization = `Bearer ${key}`;
  return h;
}

/**
 * db("GET", "bookings?select=*") → parsed JSON (or null for empty bodies).
 */
export async function db(method, path, body, prefer) {
  const { url, key } = supabaseConfig();
  const extra = prefer ? { Prefer: prefer } : {};
  const resp = await fetch(`${url}/rest/v1/${path}`, {
    method,
    headers: headersFor(key, extra),
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const text = await resp.text();
  if (!resp.ok) {
    const err = new Error(`Database error ${resp.status}: ${text.slice(0, 300)}`);
    err.status = 502;
    throw err;
  }
  return text ? JSON.parse(text) : null;
}
