/**
 * Automated Test Suite for api/ota-feeds.js
 * Verifies all security, validation, GET, and POST behaviors with mock fetch
 */
import assert from "node:assert";

// Mock environment variables
process.env.NODE_ENV = "test";
process.env.ADMIN_PASSKEY = "norasgoa2026";
process.env.SUPABASE_URL = "https://mock.supabase.co";
process.env.SUPABASE_KEY = "mock-service-role-key";

// Import handler dynamically
const { default: handler } = await import("../api/ota-feeds.js");

function createMockRes() {
  const res = {
    statusCode: 200,
    headers: {},
    body: null,
    setHeader(key, value) {
      this.headers[key.toLowerCase()] = value;
      return this;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(data) {
      this.body = data;
      return this;
    },
    send(data) {
      this.body = data;
      return this;
    },
    end() {
      return this;
    }
  };
  return res;
}

let testCount = 0;
let passedCount = 0;

async function runTest(name, fn) {
  testCount++;
  try {
    await fn();
    console.log(`  ✓ ${name}`);
    passedCount++;
  } catch (err) {
    console.error(`  ✗ ${name}:`, err.message);
    throw err;
  }
}

console.log("\n--- Testing api/ota-feeds.js ---");

// 1. Auth rejection tests (401)
await runTest("Rejects request with missing email (401)", async () => {
  const req = { method: "GET", headers: {} };
  const res = createMockRes();
  await handler(req, res);
  assert.strictEqual(res.statusCode, 401);
  assert.ok(res.body.error.includes("Unauthorized"));
});

await runTest("Rejects request with non-whitelisted email (401)", async () => {
  const req = {
    method: "GET",
    headers: {
      "x-admin-email": "hacker@evil.com",
      "x-admin-passkey": "norasgoa2026"
    }
  };
  const res = createMockRes();
  await handler(req, res);
  assert.strictEqual(res.statusCode, 401);
});

await runTest("Rejects request with wrong passkey (401)", async () => {
  const req = {
    method: "GET",
    headers: {
      "x-admin-email": "noracasinha@gmail.com",
      "x-admin-passkey": "wrongpass"
    }
  };
  const res = createMockRes();
  await handler(req, res);
  assert.strictEqual(res.statusCode, 401);
});

// 2. URL validation tests (400)
await runTest("Rejects non-HTTPS URLs in POST (400)", async () => {
  const req = {
    method: "POST",
    headers: {
      "x-admin-email": "noracasinha@gmail.com",
      "x-admin-passkey": "norasgoa2026"
    },
    body: {
      airbnb_3bhk_url: "http://insecure-airbnb.com/cal.ics"
    }
  };
  const res = createMockRes();
  await handler(req, res);
  assert.strictEqual(res.statusCode, 400);
  assert.ok(res.body.details.some(d => d.includes("must start with https://")));
});

await runTest("Rejects malformed URLs in POST (400)", async () => {
  const req = {
    method: "POST",
    headers: {
      "x-admin-email": "noracasinha@gmail.com",
      "x-admin-passkey": "norasgoa2026"
    },
    body: {
      agoda_3bhk_url: "https://not a valid url"
    }
  };
  const res = createMockRes();
  await handler(req, res);
  assert.strictEqual(res.statusCode, 400);
});

// 3. GET returns saved settings (200)
await runTest("GET returns saved feed settings and metadata (200)", async () => {
  const originalFetch = global.fetch;
  global.fetch = async (url, opts) => {
    assert.ok(url.includes("/rest/v1/ota_feed_settings?id=eq.1"));
    assert.strictEqual(opts.headers["apikey"], "mock-service-role-key");
    return {
      ok: true,
      status: 200,
      json: async () => [{
        id: 1,
        airbnb_3bhk_url: "https://airbnb.com/calendar.ics",
        airbnb_2bhk_url: "",
        airbnb_1bhk_url: "",
        agoda_3bhk_url: "",
        wandrtravel_2bhk_url: "",
        last_synced_at: "2026-11-22T10:00:00Z",
        last_sync_status: "success",
        last_sync_count: 7
      }]
    };
  };

  try {
    const req = {
      method: "GET",
      headers: {
        "x-admin-email": "pratikable@gmail.com",
        "x-admin-passkey": "norasgoa2026"
      }
    };
    const res = createMockRes();
    await handler(req, res);
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.body.airbnb_3bhk_url, "https://airbnb.com/calendar.ics");
    assert.strictEqual(res.body.last_sync_count, 7);
  } finally {
    global.fetch = originalFetch;
  }
});

// 4. POST with trigger_sync: true saves to Supabase AND triggers n8n webhook (200)
await runTest("POST with trigger_sync: true saves and calls n8n webhook", async () => {
  process.env.N8N_SYNC_WEBHOOK_URL = "https://mock-n8n.com/webhook/trigger-ota-sync";
  process.env.N8N_SYNC_SECRET = "secret-123";

  const fetchCalls = [];
  const originalFetch = global.fetch;
  global.fetch = async (url, opts) => {
    fetchCalls.push({ url, opts });
    if (url.includes("/rest/v1/ota_feed_settings")) {
      return {
        ok: true,
        status: 200,
        json: async () => [{ id: 1 }]
      };
    }
    if (url.includes("mock-n8n.com")) {
      assert.strictEqual(opts.headers["x-sync-secret"], "secret-123");
      return {
        ok: true,
        status: 200,
        json: async () => ({ status: "started" })
      };
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  try {
    const req = {
      method: "POST",
      headers: {
        "x-admin-email": "superb.amrita@gmail.com",
        "x-admin-passkey": "norasgoa2026"
      },
      body: {
        airbnb_3bhk_url: "https://www.airbnb.co.in/calendar/ical/1770074744688690270.ics?t=test",
        airbnb_2bhk_url: "",
        airbnb_1bhk_url: "",
        agoda_3bhk_url: "",
        wandrtravel_2bhk_url: "",
        trigger_sync: true
      }
    };
    const res = createMockRes();
    await handler(req, res);
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.body.saved, true);
    assert.strictEqual(res.body.sync_triggered, true);
    assert.strictEqual(res.body.webhook_status, 200);
    assert.strictEqual(fetchCalls.length, 3); // 1. upsert, 2. webhook, 3. telemetry patch
  } finally {
    global.fetch = originalFetch;
    delete process.env.N8N_SYNC_WEBHOOK_URL;
    delete process.env.N8N_SYNC_SECRET;
  }
});

// 5. POST when N8N_SYNC_WEBHOOK_URL is unset succeeds cleanly (200)
await runTest("POST when N8N_SYNC_WEBHOOK_URL is unset saves cleanly with warning", async () => {
  delete process.env.N8N_SYNC_WEBHOOK_URL;

  const originalFetch = global.fetch;
  global.fetch = async (url, opts) => {
    return {
      ok: true,
      status: 200,
      json: async () => [{ id: 1 }]
    };
  };

  try {
    const req = {
      method: "POST",
      headers: {
        "x-admin-email": "noracasinha@gmail.com",
        "x-admin-passkey": "norasgoa2026"
      },
      body: {
        airbnb_3bhk_url: "https://www.airbnb.co.in/cal.ics",
        trigger_sync: true
      }
    };
    const res = createMockRes();
    await handler(req, res);
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.body.saved, true);
    assert.strictEqual(res.body.sync_triggered, false);
    assert.ok(res.body.warning.includes("N8N_SYNC_WEBHOOK_URL not configured"));
  } finally {
    global.fetch = originalFetch;
  }
});

console.log(`\nAll ${passedCount}/${testCount} api/ota-feeds tests passed!\n`);
