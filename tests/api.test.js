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

test("inquiry needs a name and a phone or email; dates are optional", async () => {
  const noContact = mockRes();
  await inquiryHandler(req({ method: "POST", body: { guest_name: "Asha", requested_unit: "full_3bhk" } }), noContact);
  assert.equal(noContact.statusCode, 400);
  assert.match(noContact.body.error, /phone number or an email/);

  const badDates = mockRes();
  await inquiryHandler(req({ method: "POST", body: { guest_name: "A", guest_phone: "9840313449", check_in: "2020-01-01", check_out: "2020-01-03" } }), badDates);
  assert.equal(badDates.statusCode, 400);

  const bot = mockRes();
  await inquiryHandler(req({ method: "POST", body: { website: "spam" } }), bot);
  assert.equal(bot.statusCode, 200);
  assert.equal(dbCalls.length, 0);
});

test("inquiry with email only and flexible dates is saved with approximate location", async () => {
  const ok = mockRes();
  await inquiryHandler(req({
    method: "POST",
    headers: { host: "site.test", "x-vercel-ip-city": "Mumbai", "x-vercel-ip-country-region": "MH", "x-vercel-ip-country": "IN", "user-agent": "Mozilla/5.0 (iPhone)" },
    body: { guest_name: "Asha <b>", guest_email: "Asha@Example.com", requested_unit: "wing_2bhk", num_guests: 4, message: "Anniversary trip", source: "instagram / story" }
  }), ok);
  assert.equal(ok.statusCode, 200);
  const insert = dbCalls.find((c) => c.method === "POST" && c.url.includes("/inquiries"));
  const row = JSON.parse(insert.body);
  assert.equal(row.guest_name, "Asha b");
  assert.equal(row.guest_email, "asha@example.com");
  assert.equal(row.guest_phone, null);
  assert.equal(row.check_in, null);
  assert.equal(row.dates_flexible, true);
  assert.equal(row.city, "Mumbai");
  assert.equal(row.country, "IN");
  assert.equal(row.device, "mobile");
  assert.equal(row.num_guests, 4);
});

test("inquiry emails every alert recipient separately when email is set up", async () => {
  process.env.RESEND_API_KEY = "re_test";
  process.env.ALERT_EMAILS = "host1@example.com, host2@example.com";
  const sent = [];
  globalThis.fetch = async (url, opts = {}) => {
    if (url.startsWith("https://api.resend.com")) { sent.push(JSON.parse(opts.body)); return { ok: true, status: 200, text: async () => "{}" }; }
    return { ok: true, status: 200, text: async () => (url.includes("/inquiries") && opts.method === "POST" ? '[{"id":"x1"}]' : "[]") };
  };
  const res = mockRes();
  await inquiryHandler(req({ method: "POST", body: { guest_name: "Ravi", guest_phone: "98403 13449", requested_unit: "full_3bhk", check_in: "2099-01-01", check_out: "2099-01-03" } }), res);
  delete process.env.RESEND_API_KEY; delete process.env.ALERT_EMAILS;
  assert.equal(res.statusCode, 200);
  assert.deepEqual(sent.map((m) => m.to[0]), ["host1@example.com", "host2@example.com"]);
  assert.match(sent[0].subject, /Ravi/);
  assert.match(sent[0].html, /wa\.me\/919840313449/);
});
