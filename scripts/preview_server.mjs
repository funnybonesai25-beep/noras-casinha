/**
 * Nora's Casinha — Local Dev & QA Preview Server
 * ==============================================
 * Serves the full static site (index.html, admin.html, assets) and
 * provides live /api/ota-feeds endpoint (delegating to api/ota-feeds.js
 * or in-memory fallback when offline/local).
 */
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");
const PORT = process.env.PORT || 8080;

// Import the real API handler
let realOtaFeedsHandler = null;
try {
  const mod = await import("../api/ota-feeds.js");
  realOtaFeedsHandler = mod.default;
} catch (e) {
  console.warn("Could not load real ota-feeds handler:", e.message);
}

// In-memory mock store for local offline preview when SUPABASE_URL is not set
const localStore = {
  airbnb_3bhk_url: "https://www.airbnb.co.in/calendar/ical/1770074744688690270.ics?t=786dca1aa0a8491bb84087144ef7be82",
  airbnb_2bhk_url: "",
  airbnb_1bhk_url: "",
  agoda_3bhk_url: "",
  wandrtravel_2bhk_url: "",
  last_synced_at: new Date(Date.now() - 180000).toISOString(),
  last_sync_status: "success",
  last_sync_count: 7,
  updated_by: "noracasinha@gmail.com",
  updated_at: new Date().toISOString()
};

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon"
};

const server = http.createServer(async (req, res) => {
  const parsedUrl = new URL(req.url, `http://${req.headers.host || "localhost"}`);
  const pathname = parsedUrl.pathname;

  // CORS headers
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, x-admin-email, x-admin-passkey");

  if (req.method === "OPTIONS") {
    res.writeHead(200);
    return res.end();
  }

  // Route: /api/ota-feeds
  if (pathname === "/api/ota-feeds") {
    // Collect body if POST
    let body = {};
    if (req.method === "POST") {
      try {
        const buffers = [];
        for await (const chunk of req) {
          buffers.push(chunk);
        }
        const rawBody = Buffer.concat(buffers).toString("utf-8");
        body = rawBody ? JSON.parse(rawBody) : {};
      } catch (e) {
        res.writeHead(400, { "Content-Type": "application/json" });
        return res.end(JSON.stringify({ error: "Malformed JSON body" }));
      }
    }

    req.body = body;

    // Adapt response object for Vercel handler style
    const vercelRes = {
      statusCode: 200,
      headers: {},
      setHeader(key, value) {
        this.headers[key] = value;
        return this;
      },
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(data) {
        const payload = JSON.stringify(data);
        res.writeHead(this.statusCode, {
          ...this.headers,
          "Content-Type": "application/json; charset=utf-8"
        });
        res.end(payload);
        return this;
      },
      send(data) {
        res.writeHead(this.statusCode, this.headers);
        res.end(data);
        return this;
      },
      end() {
        res.writeHead(this.statusCode, this.headers);
        res.end();
        return this;
      }
    };

    // If real Supabase credentials are configured, use the real handler
    if (process.env.SUPABASE_URL && process.env.SUPABASE_KEY && realOtaFeedsHandler) {
      try {
        return await realOtaFeedsHandler(req, vercelRes);
      } catch (err) {
        console.error("Handler error:", err);
        return vercelRes.status(500).json({ error: err.message });
      }
    }

    // In-memory fallback for local preview
    const email = (req.headers["x-admin-email"] || "").toLowerCase().trim();
    const passkey = (req.headers["x-admin-passkey"] || "").trim();
    const allowed = ["noracasinha@gmail.com", "pratikable@gmail.com", "superb.amrita@gmail.com"];

    if (!email || !allowed.includes(email)) {
      return vercelRes.status(401).json({ error: "Unauthorized: Invalid admin email" });
    }
    if (passkey !== "norasgoa2026" && passkey !== "2026") {
      return vercelRes.status(401).json({ error: "Unauthorized: Invalid passkey" });
    }

    if (req.method === "GET") {
      return vercelRes.status(200).json(localStore);
    }

    if (req.method === "POST") {
      // Validate URLs
      const fields = [
        "airbnb_3bhk_url",
        "airbnb_2bhk_url",
        "airbnb_1bhk_url",
        "agoda_3bhk_url",
        "wandrtravel_2bhk_url"
      ];
      const errors = [];
      for (const f of fields) {
        const val = (body[f] || "").trim();
        if (val) {
          if (!val.startsWith("https://")) {
            errors.push(`${f}: URL must start with https://`);
          } else {
            try {
              new URL(val);
            } catch {
              errors.push(`${f}: Invalid URL format`);
            }
          }
        }
      }
      if (errors.length > 0) {
        return vercelRes.status(400).json({ error: "Invalid URLs", details: errors });
      }

      // Save to memory
      for (const f of fields) {
        localStore[f] = (body[f] || "").trim();
      }
      localStore.updated_by = email;
      localStore.updated_at = new Date().toISOString();

      if (body.trigger_sync === true) {
        localStore.last_synced_at = new Date().toISOString();
        localStore.last_sync_status = "success";
        localStore.last_sync_count = 7;
        return vercelRes.status(200).json({
          saved: true,
          sync_triggered: true,
          webhook_status: 200,
          preview_note: "Saved in preview memory store"
        });
      }

      return vercelRes.status(200).json({
        saved: true,
        sync_triggered: false,
        preview_note: "Saved in preview memory store"
      });
    }

    return vercelRes.status(405).json({ error: "Method not allowed" });
  }

  // Static File Serving
  let filePath = "";
  if (pathname === "/" || pathname === "/index.html") {
    filePath = path.join(ROOT_DIR, "index.html");
  } else if (pathname === "/admin" || pathname === "/studio" || pathname === "/admin.html") {
    filePath = path.join(ROOT_DIR, "admin.html");
  } else {
    // Check public/ first, then root
    const pubPath = path.join(ROOT_DIR, "public", pathname);
    const rootPath = path.join(ROOT_DIR, pathname);
    if (fs.existsSync(pubPath) && fs.statSync(pubPath).isFile()) {
      filePath = pubPath;
    } else if (fs.existsSync(rootPath) && fs.statSync(rootPath).isFile()) {
      filePath = rootPath;
    }
  }

  if (filePath && fs.existsSync(filePath)) {
    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] || "application/octet-stream";
    res.writeHead(200, { "Content-Type": contentType });
    return fs.createReadStream(filePath).pipe(res);
  }

  res.writeHead(404, { "Content-Type": "text/plain" });
  res.end(`404 Not Found: ${pathname}`);
});

server.listen(PORT, () => {
  console.log(`\n🏡 Nora's Casinha Dev Preview Server running at: http://localhost:${PORT}`);
  console.log(`📡 Admin Portal: http://localhost:${PORT}/admin`);
  console.log(`🌐 Public Lookbook: http://localhost:${PORT}/\n`);
});
