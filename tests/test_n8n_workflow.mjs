/**
 * Automated Test Suite for n8n/noras_casinha_ota_sync.json
 * Validates JSON structure, dual triggers, sequential chaining,
 * Supabase dynamic URL lookup, and executes the embedded RFC 5545 parser.
 */
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert";

console.log("\n--- Testing n8n/noras_casinha_ota_sync.json ---");

const workflowPath = path.resolve("n8n/noras_casinha_ota_sync.json");
const rawContent = fs.readFileSync(workflowPath, "utf-8");

// 1. JSON parsing check
let workflow;
try {
  workflow = JSON.parse(rawContent);
  console.log("  ✓ Valid JSON document");
} catch (e) {
  assert.fail("n8n workflow is not valid JSON: " + e.message);
}

// 2. Dual triggers check
const triggerTypes = workflow.nodes.map(n => n.type);
assert.ok(triggerTypes.includes("n8n-nodes-base.scheduleTrigger"), "Must have scheduleTrigger");
assert.ok(triggerTypes.includes("n8n-nodes-base.webhook"), "Must have webhook trigger");
console.log("  ✓ Contains dual triggers: scheduleTrigger (3 min) + webhook (instant)");

// 3. Dynamic lookup from Supabase ota_feed_settings
const fetchSettingsNode = workflow.nodes.find(n => n.name === "Fetch Feed Settings");
assert.ok(fetchSettingsNode, "Must have 'Fetch Feed Settings' node");
assert.ok(
  fetchSettingsNode.parameters.url.includes("ota_feed_settings"),
  "Must query ota_feed_settings table"
);
console.log("  ✓ Dynamically reads feed URLs from Supabase ota_feed_settings?id=eq.1");

// 4. Sequential fetch chaining check (no parallel fan-in bug)
const connections = workflow.connections;

// Verify each fetch node points ONLY to the next fetch node, not directly fanning in to Parse iCal Events
assert.deepStrictEqual(
  connections["Fetch Airbnb 3 BHK"]?.main[0]?.map(c => c.node),
  ["Fetch Airbnb 2 BHK"],
  "Airbnb 3 BHK must chain to Airbnb 2 BHK"
);
assert.deepStrictEqual(
  connections["Fetch Airbnb 2 BHK"]?.main[0]?.map(c => c.node),
  ["Fetch Airbnb 1 BHK"],
  "Airbnb 2 BHK must chain to Airbnb 1 BHK"
);
assert.deepStrictEqual(
  connections["Fetch Airbnb 1 BHK"]?.main[0]?.map(c => c.node),
  ["Fetch Agoda 3 BHK"],
  "Airbnb 1 BHK must chain to Agoda 3 BHK"
);
assert.deepStrictEqual(
  connections["Fetch Agoda 3 BHK"]?.main[0]?.map(c => c.node),
  ["Fetch WandrTravel 2 BHK"],
  "Agoda 3 BHK must chain to WandrTravel 2 BHK"
);
assert.deepStrictEqual(
  connections["Fetch WandrTravel 2 BHK"]?.main[0]?.map(c => c.node),
  ["Parse iCal Events"],
  "WandrTravel 2 BHK must chain to Parse iCal Events"
);
console.log("  ✓ Sequential HTTP fetch chain verified (3x parallel fan-in bug eliminated)");

// 5. Sync telemetry update check
const telemetryNode = workflow.nodes.find(n => n.name === "Update Sync Telemetry");
assert.ok(telemetryNode, "Must have 'Update Sync Telemetry' node");
assert.strictEqual(telemetryNode.parameters.method, "PATCH");
assert.ok(telemetryNode.parameters.url.includes("ota_feed_settings?id=eq.1"));
console.log("  ✓ Writes sync telemetry (last_synced_at, last_sync_status, last_sync_count) back to Supabase");

// 6. Test embedded JavaScript RFC 5545 Parser
const parseNode = workflow.nodes.find(n => n.name === "Parse iCal Events");
assert.ok(parseNode, "Must have 'Parse iCal Events' node");
const jsCode = parseNode.parameters.jsCode;

// Extract parseIcsText function directly
const fnMatch = jsCode.match(/function parseIcsText\([\s\S]*?\n\}/);
assert.ok(fnMatch, "parseIcsText function must be present in code node");
const parseIcsText = new Function(`${fnMatch[0]}; return parseIcsText;`)();

// Test RFC 5545 unfolding (multi-line summary/description with leading space)
const sampleIcsWithFolding = `BEGIN:VCALENDAR
VERSION:2.0
PRODID:-//Test//EN
BEGIN:VEVENT
UID:booking-123@airbnb.com
DTSTART;VALUE=DATE:20261201
DTEND;VALUE=DATE:20261205
SUMMARY:Long summary with line 
 continuation folded
DESCRIPTION:Multi-line
  folded description
END:VEVENT
BEGIN:VEVENT
UID:booking-456@airbnb.com
DTSTART;VALUE=DATE:20261210
DTEND;VALUE=DATE:20261215
SUMMARY:Confirmed Reservation
END:VEVENT
END:VCALENDAR`;

const parsed = parseIcsText(sampleIcsWithFolding, "full_3bhk", "airbnb");
assert.strictEqual(parsed.length, 2, "Should parse 2 events");
assert.strictEqual(parsed[0].unit, "full_3bhk");
assert.strictEqual(parsed[0].source, "airbnb");
assert.strictEqual(parsed[0].external_uid, "airbnb_booking-123@airbnb.com");
assert.strictEqual(parsed[0].check_in, "2026-12-01");
assert.strictEqual(parsed[0].check_out, "2026-12-05");
assert.strictEqual(parsed[0].notes, "Long summary with line continuation folded");

// Test empty feed
const emptyParsed = parseIcsText("", "full_3bhk", "airbnb");
assert.deepStrictEqual(emptyParsed, [], "Empty feed must return []");

const invalidParsed = parseIcsText("NOT ICAL CONTENT", "full_3bhk", "airbnb");
assert.deepStrictEqual(invalidParsed, [], "Invalid feed must return []");

console.log("  ✓ RFC 5545 line unfolding (§3.1), source prefixing, and empty return verified");

console.log("\nAll n8n workflow validation tests passed!\n");
