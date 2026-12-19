import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";

process.env.SUPABASE_URL = "https://mock.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-key";
process.env.ADMIN_PASSKEY = "correct horse battery staple";
process.env.ADMIN_EMAILS = "owner@example.com, Admin@Example.com";
process.env.SYNC_SECRET = "s".repeat(32);

const auth = await import("../lib/auth.js");
const { default: sessionHandler } = await import("../api/admin-session.js");
const { default: syncHandler } = await import("../api/sync.js");
const { default: feedsHandler } = await import("../api/ota-feeds.js");
const { default: inquiryHandler } = await import("../api/inquiry.js");

function mockRes() {
  return {
    statusCode: 200, headers: {}, body: undefined,
    setHeader(k, v) { this.headers[k.toLowerCase()] = v; return this; },
    status(c) { this.statusCode = c; return this; },
    json(d) { this.body = d; return this; },
    send(d) { this.body = d; return this; }
  };
}
const req = (o) => ({ method: "GET", headers: { host: "site.test" }, query: {}, body: {}, ...o });

let dbCalls;
beforeEach(() => {
  dbCalls = [];
  globalThis.fetch = async (url, opts = {}) => {
    dbCalls.push({ url, method: opts.method || "GET", body: opts.body });
    return { ok: true, status: 200, text: async () => "[]" };
  };
});

test("no hard-coded credentials: old PIN and old passkey are rejected", () => {
  assert.equal(auth.checkCredentials("owner@example.com", "2026"), null);
  assert.equal(auth.checkCredentials("owner@example.com", "norasgoa2026"), null);
  assert.equal(auth.checkCredentials("stranger@example.com", process.env.ADMIN_PASSKEY), null);
  assert.equal(auth.checkCredentials(" ADMIN@example.com ", process.env.ADMIN_PASSKEY), "admin@example.com");
});

test("session cookie round-trips and rejects tampering", () => {
  const cookie = auth.createSessionCookie("owner@example.com").split(";")[0];
  assert.match(auth.createSessionCookie("owner@example.com"), /HttpOnly; Secure; SameSite=Strict/);
  assert.equal(auth.sessionEmail({ headers: { cookie } }), "owner@example.com");
  const forged = cookie.replace(/nc_admin=[^.]+/, "nc_admin=" + Buffer.from("admin@example.com").toString("base64url"));
  assert.equal(auth.sessionEmail({ headers: { cookie: forged } }), null);
});

test("sign-in works with correct passkey and sets cookie", async () => {
  const res = mockRes();
  await sessionHandler(req({ method: "POST", body: { email: "owner@example.com", passkey: process.env.ADMIN_PASSKEY } }), res);
  assert.equal(res.statusCode, 200);
  assert.match(res.headers["set-cookie"], /^nc_admin=/);
});

test("sign-in fails with wrong passkey and from other sites", async () => {
  const res = mockRes();
  await sessionHandler(req({ method: "POST", body: { email: "owner@example.com", passkey: "2026" } }), res);
  assert.equal(res.statusCode, 401);
  const res2 = mockRes();
  await sessionHandler(req({ method: "POST", headers: { host: "site.test", origin: "https://evil.test" }, body: {} }), res2);
  assert.equal(res2.statusCode, 403);
});

test("sign-in is rate limited", async () => {
  globalThis.fetch = async () => ({ ok: true, status: 200, text: async () => JSON.stringify(Array(8).fill({ id: 1 })) });
  const res = mockRes();
  await sessionHandler(req({ method: "POST", body: { email: "owner@example.com", passkey: process.env.ADMIN_PASSKEY } }), res);
  assert.equal(res.statusCode, 429);
});

test("sync requires the secret or an admin session", async () => {
  const res = mockRes();
  await syncHandler(req({ method: "POST", headers: { host: "site.test", authorization: "Bearer wrong" } }), res);
  assert.equal(res.statusCode, 401);
  const ok = mockRes();
  await syncHandler(req({ method: "POST", headers: { host: "site.test", authorization: `Bearer ${process.env.SYNC_SECRET}` } }), ok);
  assert.equal(ok.statusCode, 200);
});

test("calendar link settings need a session and only accept Airbnb/Agoda links", async () => {
  const anon = mockRes();
  await feedsHandler(req({}), anon);
  assert.equal(anon.statusCode, 401);

  const cookie = auth.createSessionCookie("owner@example.com").split(";")[0];
  const bad = mockRes();
  await feedsHandler(req({ method: "POST", headers: { host: "site.test", cookie }, body: { airbnb_3bhk_url: "https://evil.test/cal.ics" } }), bad);
  assert.equal(bad.statusCode, 400);

  const good = mockRes();
  await feedsHandler(req({ method: "POST", headers: { host: "site.test", cookie }, body: { airbnb_3bhk_url: "https://www.airbnb.co.in/calendar/ical/1.ics?s=x", agoda_2bhk_url: "https://ycs.agoda.com/en-us/x.ics" } }), good);
  assert.equal(good.statusCode, 200);
});

test("inquiry validates input, ignores bots, and saves to our own database", async () => {
  const bad = mockRes();
  await inquiryHandler(req({ method: "POST", body: { guest_name: "A", requested_unit: "full_3bhk", check_in: "2020-01-01", check_out: "2020-01-03" } }), bad);
  assert.equal(bad.statusCode, 400);

  const bot = mockRes();
  await inquiryHandler(req({ method: "POST", body: { website: "spam" } }), bot);
  assert.equal(bot.statusCode, 200);
  assert.equal(dbCalls.length, 0);

  const ok = mockRes();
  await inquiryHandler(req({ method: "POST", body: { guest_name: "Asha <b>", guest_phone: "+91 98", requested_unit: "wing_2bhk", check_in: "2099-01-01", check_out: "2099-01-04" } }), ok);
  assert.equal(ok.statusCode, 200);
  const insert = dbCalls.find((c) => c.method === "POST");
  assert.ok(insert.url.startsWith("https://mock.supabase.co/rest/v1/inquiries"));
  assert.equal(JSON.parse(insert.body).guest_name, "Asha b");
});
