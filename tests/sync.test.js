import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { runSync } from "../lib/sync.js";

/** In-memory stand-in for the Supabase REST helper (only what sync uses). */
function fakeDb(initialBookings, settings) {
  const state = { bookings: [...initialBookings], settings: { id: 1, ...settings } };
  const db = async (method, path, body) => {
    const [table, qs = ""] = path.split("?");
    const params = new URLSearchParams(qs);
    if (table === "ota_feed_settings") {
      if (method === "GET") return [state.settings];
      if (method === "PATCH") { Object.assign(state.settings, body); return null; }
    }
    if (table === "bookings") {
      if (method === "POST") {
        for (const row of body) {
          const i = state.bookings.findIndex((b) => b.external_uid === row.external_uid);
          if (i >= 0) state.bookings[i] = { ...state.bookings[i], ...row };
          else state.bookings.push(row);
        }
        return null;
      }
      const feed = params.get("feed_key");
      const match = (b) => {
        if (feed === "not.is.null" && !b.feed_key) return false;
        if (feed && feed.startsWith("eq.") && b.feed_key !== feed.slice(3)) return false;
        const co = params.get("check_out");
        if (co?.startsWith("gte.") && !(b.check_out >= co.slice(4))) return false;
        if (co?.startsWith("lt.") && !(b.check_out < co.slice(3))) return false;
        const uids = params.get("external_uid");
        if (uids?.startsWith("in.")) {
          const list = uids.slice(4, -1).split(",").map((x) => JSON.parse(x));
          if (!list.includes(b.external_uid)) return false;
        }
        return true;
      };
      if (method === "GET") return state.bookings.filter(match).map((b) => ({ external_uid: b.external_uid }));
      if (method === "DELETE") { state.bookings = state.bookings.filter((b) => !match(b)); return null; }
    }
    throw new Error(`unexpected ${method} ${path}`);
  };
  return { db, state };
}

const cal = (events) => [
  "BEGIN:VCALENDAR",
  ...events.flatMap(([uid, s, e, summary]) => ["BEGIN:VEVENT", `UID:${uid}`, `DTSTART;VALUE=DATE:${s}`, `DTEND;VALUE=DATE:${e}`, `SUMMARY:${summary}`, "END:VEVENT"]),
  "END:VCALENDAR"
].join("\r\n");

let responses;
beforeEach(() => {
  responses = {};
  globalThis.fetch = async (url) => {
    const r = responses[url];
    if (!r) throw new Error("network down");
    return { ok: r.status === 200, status: r.status, text: async () => r.body };
  };
});

const future = (days) => {
  const d = new Date(); d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10).replace(/-/g, "");
};

test("stores events, classifies them, and leaves direct bookings alone", async () => {
  const { db, state } = fakeDb(
    [{ external_uid: "direct-1", feed_key: null, unit: "wing_1bhk", check_out: "2099-01-01" }],
    { airbnb_3bhk_url: "https://a/3", airbnb_2bhk_url: "https://a/2" }
  );
  responses["https://a/3"] = { status: 200, body: cal([["r1", future(5), future(8), "Reserved"], ["b1", future(20), future(25), "Airbnb (Not available)"]]) };
  responses["https://a/2"] = { status: 200, body: cal([["r2", future(10), future(12), "Reserved"]]) };

  const report = await runSync(db);
  assert.equal(report.status, "success");
  assert.equal(report.feeds.airbnb_full_3bhk.reservations, 1);
  assert.equal(report.feeds.airbnb_full_3bhk.blocks, 1);
  const b1 = state.bookings.find((b) => b.external_uid === "airbnb_full_3bhk:b1");
  assert.equal(b1.kind, "block");
  assert.equal(b1.unit, "full_3bhk");
  assert.ok(state.bookings.find((b) => b.external_uid === "direct-1"));
  assert.equal(state.settings.last_sync_status, "success");
});

test("releases events that disappear (cancellations)", async () => {
  const { db, state } = fakeDb([], { airbnb_3bhk_url: "https://a/3" });
  responses["https://a/3"] = { status: 200, body: cal([["r1", future(5), future(8), "Reserved"], ["r2", future(9), future(10), "Reserved"]]) };
  await runSync(db);
  responses["https://a/3"] = { status: 200, body: cal([["r1", future(5), future(8), "Reserved"]]) };
  const report = await runSync(db);
  assert.equal(report.feeds.airbnb_full_3bhk.released, 1);
  assert.deepEqual(state.bookings.map((b) => b.external_uid), ["airbnb_full_3bhk:r1"]);
});

test("a failing feed changes nothing for that feed", async () => {
  const { db, state } = fakeDb([], { airbnb_3bhk_url: "https://a/3" });
  responses["https://a/3"] = { status: 200, body: cal([["r1", future(5), future(8), "Reserved"]]) };
  await runSync(db);
  responses["https://a/3"] = { status: 429, body: "slow down" };
  const report = await runSync(db);
  assert.equal(report.status, "partial");
  assert.equal(report.feeds.airbnb_full_3bhk.ok, false);
  assert.equal(state.bookings.length, 1);

  responses["https://a/3"] = { status: 200, body: "<html>error</html>" };
  const report2 = await runSync(db);
  assert.equal(report2.feeds.airbnb_full_3bhk.error, "Link did not return a calendar");
  assert.equal(state.bookings.length, 1);
});

test("holds the release if a busy feed suddenly comes back empty", async () => {
  const { db, state } = fakeDb([], { airbnb_3bhk_url: "https://a/3" });
  responses["https://a/3"] = { status: 200, body: cal([["r1", future(1), future(2), "Reserved"], ["r2", future(3), future(4), "Reserved"], ["r3", future(5), future(6), "Reserved"]]) };
  await runSync(db);
  responses["https://a/3"] = { status: 200, body: cal([]) };
  const report = await runSync(db);
  assert.ok(report.feeds.airbnb_full_3bhk.release_held);
  assert.equal(state.bookings.length, 3);
});

test("dry run writes nothing", async () => {
  const { db, state } = fakeDb([], { airbnb_3bhk_url: "https://a/3" });
  responses["https://a/3"] = { status: 200, body: cal([["r1", future(5), future(8), "Reserved"]]) };
  const report = await runSync(db, { dryRun: true });
  assert.equal(report.feeds.airbnb_full_3bhk.events, 1);
  assert.equal(state.bookings.length, 0);
  assert.equal(state.settings.last_sync_status, undefined);
});
