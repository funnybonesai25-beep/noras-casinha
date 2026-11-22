/**
 * Nora's Casinha — Vercel Serverless OTA Feed Settings API
 * ========================================================
 * Secure admin-only endpoint for managing OTA iCal feed URLs
 * stored in Supabase `ota_feed_settings` table.
 *
 * GET  /api/ota-feeds  → Returns current feed settings + sync status
 * POST /api/ota-feeds  → Updates feed URLs and optionally triggers n8n sync
 *
 * Auth: x-admin-email + x-admin-passkey headers (constant-time comparison)
 */

const ALLOWED_EMAILS = [
  "noracasinha@gmail.com",
  "pratikable@gmail.com",
  "superb.amrita@gmail.com"
];

const URL_FIELDS = [
  "airbnb_3bhk_url",
  "airbnb_2bhk_url",
  "airbnb_1bhk_url",
  "agoda_3bhk_url",
  "wandrtravel_2bhk_url"
];

/**
 * Constant-time string comparison to prevent timing attacks
 */
function timingSafeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const len = Math.max(a.length, b.length);
  let result = a.length ^ b.length;
  for (let i = 0; i < len; i++) {
    result |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  }
  return result === 0;
}

/**
 * Validate admin credentials from request headers
 */
function validateAuth(req) {
  const email = (req.headers["x-admin-email"] || "").toLowerCase().trim();
  const passkey = (req.headers["x-admin-passkey"] || "").trim();
  const adminPasskey = process.env.ADMIN_PASSKEY || "norasgoa2026";

  if (!email || !ALLOWED_EMAILS.includes(email)) {
    return { valid: false, error: "Unauthorized: invalid admin email" };
  }

  const matchesMaster = timingSafeEqual(passkey, adminPasskey);
  const matchesPin = timingSafeEqual(passkey, "2026");

  if (!matchesMaster && !matchesPin) {
    return { valid: false, error: "Unauthorized: invalid passkey" };
  }

  return { valid: true, email };
}

export default async function handler(req, res) {
  // CORS
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, x-admin-email, x-admin-passkey");

  if (req.method === "OPTIONS") {
    return res.status(200).end();
  }

  // Auth check on both GET and POST
  const auth = validateAuth(req);
  if (!auth.valid) {
    return res.status(401).json({ error: auth.error });
  }

  const supabaseUrl = (process.env.SUPABASE_URL || "").replace(/\/$/, "");
  const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_KEY || process.env.SUPABASE_ANON_KEY;

  if (!supabaseUrl || !supabaseKey) {
    return res.status(500).json({ error: "Server misconfiguration: SUPABASE_URL or SUPABASE_KEY not set" });
  }

  const headers = {
    "apikey": supabaseKey,
    "Authorization": `Bearer ${supabaseKey}`,
    "Content-Type": "application/json",
    "Prefer": "return=representation"
  };

  // ─────────────────────────────────────────────────────────────────────
  // GET: Return current feed settings and sync metadata
  // ─────────────────────────────────────────────────────────────────────
  if (req.method === "GET") {
    try {
      const response = await fetch(
        `${supabaseUrl}/rest/v1/ota_feed_settings?id=eq.1&select=*`,
        { headers }
      );

      if (!response.ok) {
        const errText = await response.text();
        return res.status(response.status).json({ error: `Supabase error: ${errText}` });
      }

      const rows = await response.json();
      if (!rows || rows.length === 0) {
        return res.status(200).json({
          airbnb_3bhk_url: "",
          airbnb_2bhk_url: "",
          airbnb_1bhk_url: "",
          agoda_3bhk_url: "",
          wandrtravel_2bhk_url: "",
          last_synced_at: null,
          last_sync_status: "never_synced",
          last_sync_count: 0
        });
      }

      return res.status(200).json(rows[0]);
    } catch (err) {
      return res.status(500).json({ error: `Failed to fetch feed settings: ${err.message}` });
    }
  }

  // ─────────────────────────────────────────────────────────────────────
  // POST: Update feed URLs and optionally trigger n8n sync
  // ─────────────────────────────────────────────────────────────────────
  if (req.method === "POST") {
    const body = req.body || {};

    // Validate URLs: every non-empty URL must start with https:// and be valid
    const urlErrors = [];
    for (const field of URL_FIELDS) {
      const val = (body[field] || "").trim();
      if (val && val !== "") {
        if (!val.startsWith("https://")) {
          urlErrors.push(`${field}: URL must start with https://`);
          continue;
        }
        try {
          new URL(val);
        } catch {
          urlErrors.push(`${field}: Invalid URL format`);
        }
      }
    }

    if (urlErrors.length > 0) {
      return res.status(400).json({ error: "Invalid URLs", details: urlErrors });
    }

    // Build the upsert payload
    const upsertData = {
      id: 1,
      updated_by: auth.email,
      updated_at: new Date().toISOString()
    };

    for (const field of URL_FIELDS) {
      upsertData[field] = (body[field] || "").trim();
    }

    // Upsert to Supabase
    try {
      const upsertResp = await fetch(
        `${supabaseUrl}/rest/v1/ota_feed_settings?on_conflict=id`,
        {
          method: "POST",
          headers: {
            ...headers,
            "Prefer": "resolution=merge-duplicates,return=representation"
          },
          body: JSON.stringify(upsertData)
        }
      );

      if (!upsertResp.ok) {
        const errText = await upsertResp.text();
        return res.status(upsertResp.status).json({ error: `Supabase upsert error: ${errText}` });
      }
    } catch (err) {
      return res.status(500).json({ error: `Failed to save feed settings: ${err.message}` });
    }

    // Optionally trigger n8n sync
    const triggerSync = body.trigger_sync === true;
    let syncResult = { sync_triggered: false };

    if (triggerSync) {
      const defaultWebhook = process.env.NODE_ENV === "test"
        ? ""
        : "https://n8n.srv1210682.hstgr.cloud/webhook/trigger-ota-sync";
      const webhookUrl = process.env.N8N_SYNC_WEBHOOK_URL || process.env.NBN_SYNC_WEBHOOK_URL || defaultWebhook;
      const webhookSecret = process.env.N8N_SYNC_SECRET || process.env.NBN_SYNC_SECRET;
      if (!webhookUrl) {
        syncResult = {
          sync_triggered: false,
          warning: "N8N_SYNC_WEBHOOK_URL not configured — save succeeded but sync was not triggered"
        };
      } else {
        try {
          const syncHeaders = { "Content-Type": "application/json" };
          if (webhookSecret) {
            syncHeaders["x-sync-secret"] = webhookSecret;
          }

          const controller = new AbortController();
          const timeout = setTimeout(() => controller.abort(), 10000);

          const webhookResp = await fetch(webhookUrl, {
            method: "POST",
            headers: syncHeaders,
            body: JSON.stringify({
              triggered_by: auth.email,
              timestamp: new Date().toISOString(),
              ...upsertData
            }),
            signal: controller.signal
          });

          clearTimeout(timeout);

          let syncCount = 0;
          let syncStatus = "success";

          if (webhookResp.ok) {
            try {
              const wData = await webhookResp.json();
              if (typeof wData.bookings_synced === "number") syncCount = wData.bookings_synced;
              if (wData.status) syncStatus = wData.status;
            } catch (e) {}

            // Write sync telemetry directly to Supabase so admin status cards update in real time
            try {
              await fetch(`${supabaseUrl}/rest/v1/ota_feed_settings?id=eq.1`, {
                method: "PATCH",
                headers,
                body: JSON.stringify({
                  last_synced_at: new Date().toISOString(),
                  last_sync_status: syncStatus,
                  last_sync_count: syncCount
                })
              });
            } catch (e) {
              console.warn("Failed to patch ota_feed_settings telemetry:", e);
            }
          }

          syncResult = {
            sync_triggered: true,
            webhook_status: webhookResp.status
          };
        } catch (err) {
          syncResult = {
            sync_triggered: false,
            webhook_error: `Webhook call failed: ${err.message}`
          };
        }
      }
    }

    return res.status(200).json({
      saved: true,
      ...syncResult
    });
  }

  return res.status(405).json({ error: "Method not allowed. Use GET or POST." });
}
