import { test } from "node:test";
import assert from "node:assert/strict";
import { evaluateAlerts } from "../lib/alerts.js";

const report = (ok) => ({ feeds: { airbnb_wing_2bhk: { label: "Airbnb · 2 BHK", configured: true, ok, error: ok ? undefined : "HTTP 404" }, agoda_full_3bhk: { configured: false } } });
const t0 = new Date("2026-12-19T10:00:00Z");
const at = (min) => new Date(t0.getTime() + min * 60000);

test("no email for a short blip; one email after an hour; one recovery email", () => {
  let r = evaluateAlerts({}, report(false), t0);
  assert.equal(r.failing.length, 0);
  assert.equal(r.state.airbnb_wing_2bhk.failing_since, t0.toISOString());

  r = evaluateAlerts(r.state, report(false), at(45));
  assert.equal(r.failing.length, 0);

  r = evaluateAlerts(r.state, report(false), at(61));
  assert.equal(r.failing.length, 1);
  assert.equal(r.failing[0].error, "HTTP 404");

  r = evaluateAlerts(r.state, report(false), at(120));
  assert.equal(r.failing.length, 0, "only alerts once");

  r = evaluateAlerts(r.state, report(true), at(135));
  assert.equal(r.recovered.length, 1);
  assert.deepEqual(r.state, {});
});

test("a blip that recovers before an hour sends nothing", () => {
  let r = evaluateAlerts({}, report(false), t0);
  r = evaluateAlerts(r.state, report(true), at(30));
  assert.equal(r.failing.length, 0);
  assert.equal(r.recovered.length, 0);
});
