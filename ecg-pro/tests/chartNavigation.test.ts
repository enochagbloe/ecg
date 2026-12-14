import assert from "node:assert/strict";
import { test } from "node:test";
import type { AnalyticsBucket, AnalyticsData } from "../server/services/analyticsService";
import { boundedWindow, bucketAtTime, chartCsv, chooseResolution, displayedReading, exploreWindow,
  initialNavigation, maximumWindowMs, panWindow, sameWindow, zoomWindow } from "../app/components/chartNavigation";

const now = Date.parse("2026-12-14T12:00:00Z");
const day = { start: now - 86400000, end: now };
const bucket: AnalyticsBucket = {
  start: "2026-12-14T08:00:00.125Z", end: "2026-12-14T08:00:01.000Z", firstPulseAt: "2026-12-14T08:00:00.500Z",
  pulseCount: 1, powerKw: 3.6, peakKw: 7.2, energyKWh: .001, intervalEnergyKWh: .000875,
  coverage: 1, intervalSeconds: .5,
};
const gap: AnalyticsBucket = { ...bucket, start: bucket.end, end: "2026-12-14T08:00:02.000Z", firstPulseAt: null,
  pulseCount: 0, powerKw: null, peakKw: null, energyKWh: 0, intervalEnergyKWh: 0, coverage: 0, intervalSeconds: null };
function data() {
  return { deviceId: "ECG-001", timezone: "Africa/Accra", resolution: "seconds", buckets: [bucket, gap] } as AnalyticsData;
}

test("zoom progresses from a day to seconds while every request stays within 1,800 buckets", () => {
  let window = day;
  for (let i = 0; i < 20; i++) {
    const resolution = chooseResolution(window);
    const seconds = { seconds: 1, minutes: 60, hours: 3600, days: 86400 }[resolution];
    assert.ok(Math.ceil((window.end - window.start) / (seconds * 1000)) + 2 <= 1800);
    window = zoomWindow(window, .5, .5, now);
  }
  assert.equal(chooseResolution(day), "minutes");
  assert.equal(chooseResolution({ start: now - 20 * 60000, end: now }), "seconds");
  assert.equal(chooseResolution({ start: now - 7 * 86400000, end: now }), "hours");
  assert.equal(chooseResolution({ start: now - 30 * 86400000, end: now }), "hours");
  assert.equal(chooseResolution({ start: now - maximumWindowMs, end: now }), "days");
});

test("manual resolution remains a preference; oversized windows are safely coarsened", () => {
  assert.equal(chooseResolution(day, "seconds"), "minutes");
  assert.equal(chooseResolution({ start: now - 60000, end: now }, "hours"), "hours");
  assert.throws(() => chooseResolution({ start: 0, end: now * 100 }));
});

test("pointer-anchored zoom preserves the inspected time and reset does not rewrite the selected period", () => {
  const window = zoomWindow(day, .5, .25, now);
  assert.equal(window.start + (window.end - window.start) * .25, day.start + 86400000 * .25);
  const first = exploreWindow(initialNavigation, window, day);
  const second = exploreWindow(first, zoomWindow(window, .5, .5, now), { start: day.start + 5000, end: day.end + 5000 });
  assert.deepEqual(second.home, day); // Later live time cannot replace the original window.
  assert.strictEqual(exploreWindow(second, second.window!, day), second);
  assert.deepEqual(initialNavigation, { window: null, home: null });
  assert.equal(day.end - day.start, 86400000);
});

test("pan backward/forward preserves duration and never requests future timestamps", () => {
  const previous = panWindow(day, -86400000, now);
  assert.equal(previous.end, day.start);
  assert.deepEqual(panWindow(previous, 86400000, now), day);
  assert.deepEqual(panWindow(day, 86400000, now), day);
  const zoomedOut = zoomWindow(day, 2, .5, now);
  assert.equal(zoomedOut.end, now);
  assert.equal(zoomedOut.end - zoomedOut.start, 2 * 86400000);
});

test("navigation clamps minimum/maximum windows, including extreme pinch and wheel inputs", () => {
  assert.equal(zoomWindow(day, .000000001, .5, now).end - zoomWindow(day, .000000001, .5, now).start, 1000);
  assert.equal(zoomWindow(day, 10000, .5, now).end - zoomWindow(day, 10000, .5, now).start, maximumWindowMs);
  assert.throws(() => boundedWindow({ start: NaN, end: now }, now));
  assert.throws(() => boundedWindow({ start: now, end: now }, now));
  assert.equal(sameWindow(day, { ...day }), true);
  assert.equal(sameWindow(day, null), false);
});

test("tapping finds the original bucket, preserves millisecond timestamps, and identifies gaps", () => {
  const buckets = [bucket, gap];
  assert.strictEqual(bucketAtTime(buckets, Date.parse(bucket.firstPulseAt!)), bucket);
  assert.strictEqual(bucketAtTime(buckets, Date.parse(bucket.end)), gap);
  assert.equal(bucketAtTime(buckets, Date.parse(gap.end)), null);
  assert.equal(bucketAtTime(buckets, Date.parse(bucket.start) - 1), null);
  assert.equal(displayedReading(gap, "powerKw"), null);
  assert.equal(displayedReading(gap, "energyKWh"), null);
  assert.equal(displayedReading(bucket, "peakKw"), 7.2);
});

test("CSV exports one row per returned bucket, not renderer endpoints, and leaves missing power blank", () => {
  const original = data();
  const before = structuredClone(original);
  const csv = chartCsv(original, "powerKw");
  const lines = csv.trimEnd().split("\r\n");
  assert.equal(lines.length, 3);
  assert.ok(lines[1].includes('"2026-12-14T08:00:00.125Z"'));
  assert.ok(lines[1].includes('"powerKw","seconds","Africa/Accra"'));
  assert.ok(lines[1].includes('"available","3.6","kW"'));
  assert.ok(lines[2].includes('"unavailable","","kW","",""'));
  assert.ok(lines[2].includes('"0","0","0","0","",""')); // Original returned counts/energy only.
  assert.deepEqual(original, before);
});

test("CSV distinguishes energy/peak metrics and resists spreadsheet formula injection", () => {
  const input = { ...data(), deviceId: '=HYPERLINK("bad")', timezone: "America/New_York" };
  const csv = chartCsv(input, "energyKWh");
  assert.ok(csv.includes('"\'=HYPERLINK(""bad"")"'));
  assert.ok(csv.includes('"available","0.001","kWh"'));
  assert.ok(csv.includes('"2026-12-14 03:00:00"'));
  assert.ok(csv.includes('"unavailable","","kWh"'));
  assert.ok(chartCsv(data(), "peakKw").includes('"available","7.2","kW"'));
});
