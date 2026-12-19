import { test } from "node:test";
import assert from "node:assert/strict";
import { parseIcs, classifyEvent, generateIcs } from "../lib/ical.js";
import { blockedNights, toSpans, unitsClosedBy } from "../lib/availability.js";

const AIRBNB = [
  "BEGIN:VCALENDAR", "PRODID:-//Airbnb Inc//Hosting Calendar 1.0//EN", "VERSION:2.0",
  "BEGIN:VEVENT", "DTEND;VALUE=DATE:20270105", "DTSTART;VALUE=DATE:20270102",
  "UID:1418fb94e984-abc@airbnb.com", "DESCRIPTION:Reservation URL: https://www.airbnb.com/hosting/reservations/details/HM\\n", " ABC123", "SUMMARY:Reserved", "END:VEVENT",
  "BEGIN:VEVENT", "DTEND;VALUE=DATE:20270112", "DTSTART;VALUE=DATE:20270110",
  "UID:7f3a-def@airbnb.com", "SUMMARY:Airbnb (Not available)", "END:VEVENT",
  "BEGIN:VEVENT", "DTEND;VALUE=DATE:20270110", "DTSTART;VALUE=DATE:20270110",
  "UID:zero-length@airbnb.com", "SUMMARY:Reserved", "END:VEVENT",
  "END:VCALENDAR", ""
].join("\r\n");

test("parses Airbnb feed, unfolds lines, skips zero-length events", () => {
  const { valid, events } = parseIcs(AIRBNB);
  assert.equal(valid, true);
  assert.equal(events.length, 2);
  assert.deepEqual(events[0], { uid: "1418fb94e984-abc@airbnb.com", start: "2027-01-02", end: "2027-01-05", summary: "Reserved", kind: "reservation" });
  assert.equal(events[1].kind, "block");
});

test("handles DATE-TIME values and cancelled events", () => {
  const ics = "BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:a1\nDTSTART:20270301T140000Z\nDTEND:20270303T110000Z\nSUMMARY:Booking 12345\nEND:VEVENT\nBEGIN:VEVENT\nUID:a2\nDTSTART:20270305\nDTEND:20270306\nSTATUS:CANCELLED\nEND:VEVENT\nEND:VCALENDAR";
  const { events } = parseIcs(ics);
  assert.equal(events.length, 1);
  assert.equal(events[0].start, "2027-03-01");
  assert.equal(events[0].end, "2027-03-03");
  assert.equal(events[0].kind, "reservation");
});

test("rejects things that are not calendars", () => {
  assert.equal(parseIcs("<html>Too many requests</html>").valid, false);
  assert.equal(parseIcs(undefined).valid, false);
});

test("classifies summaries", () => {
  assert.equal(classifyEvent("Reserved"), "reservation");
  assert.equal(classifyEvent("Airbnb (Not available)"), "block");
  assert.equal(classifyEvent("Closed - Not available"), "block");
  assert.equal(classifyEvent("CLOSED"), "block");
  assert.equal(classifyEvent("Agoda booking 998"), "reservation");
});

test("flat rules: which units each entry closes", () => {
  assert.deepEqual(unitsClosedBy({ unit: "full_3bhk", kind: "reservation" }), ["full_3bhk", "wing_2bhk", "wing_1bhk"]);
  assert.deepEqual(unitsClosedBy({ unit: "full_3bhk", kind: "block" }), ["full_3bhk"]);
  assert.deepEqual(unitsClosedBy({ unit: "wing_2bhk", kind: "block" }), ["wing_2bhk"]);
  assert.deepEqual(unitsClosedBy({ unit: "wing_1bhk", kind: "reservation" }), ["wing_1bhk", "full_3bhk"]);
});

test("blocked nights respect check-out day, start date, and status", () => {
  const nights = blockedNights([
    { unit: "wing_2bhk", kind: "reservation", check_in: "2027-01-01", check_out: "2027-01-03", status: "confirmed" },
    { unit: "full_3bhk", kind: "block", check_in: "2027-01-05", check_out: "2027-01-06", status: "confirmed" },
    { unit: "wing_1bhk", kind: "reservation", check_in: "2027-01-08", check_out: "2027-01-09", status: "cancelled" },
    { unit: "full_3bhk", kind: "reservation", check_in: "2026-12-20", check_out: "2026-12-31", status: "confirmed" }
  ], "2026-12-30", 30);
  assert.deepEqual([...nights.wing_2bhk].sort(), ["2026-12-30", "2027-01-01", "2027-01-02"]);
  assert.deepEqual([...nights.full_3bhk].sort(), ["2026-12-30", "2027-01-01", "2027-01-02", "2027-01-05"]);
  assert.deepEqual([...nights.wing_1bhk].sort(), ["2026-12-30"]);
});

test("spans merge consecutive nights with exclusive end", () => {
  assert.deepEqual(toSpans(new Set(["2027-01-02", "2027-01-01", "2027-01-05"])), [
    { start: "2027-01-01", end: "2027-01-03" },
    { start: "2027-01-05", end: "2027-01-06" }
  ]);
});

test("generated calendar round-trips through the parser", () => {
  const ics = generateIcs({ calendarName: "Test, Inc", unitKey: "wing_2bhk", spans: [{ start: "2027-01-01", end: "2027-01-03" }], domain: "x.test" });
  const { events } = parseIcs(ics);
  assert.equal(events.length, 1);
  assert.equal(events[0].end, "2027-01-03");
  assert.match(ics, /X-WR-CALNAME:Test\\, Inc/);
});

test("wing blocks do not close the full flat (Airbnb 3 BHK open on 21-22 Dec)", () => {
  const nights = blockedNights([
    { unit: "wing_2bhk", kind: "block", check_in: "2026-12-19", check_out: "2027-01-10", status: "confirmed" },
    { unit: "wing_1bhk", kind: "block", check_in: "2026-12-19", check_out: "2027-01-10", status: "confirmed" },
    { unit: "full_3bhk", kind: "reservation", check_in: "2026-12-19", check_out: "2026-12-21", status: "confirmed" }
  ], "2026-12-19", 30);
  assert.equal(nights.full_3bhk.has("2026-12-21"), false);
  assert.equal(nights.full_3bhk.has("2026-12-22"), false);
  assert.equal(nights.full_3bhk.has("2026-12-20"), true);
  assert.equal(nights.wing_2bhk.has("2026-12-21"), true);
});
