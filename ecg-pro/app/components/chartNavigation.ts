import type { AnalyticsBucket, AnalyticsData } from "../../server/services/analyticsService";
import { maxPoints, resolutions, type Resolution } from "../../server/services/analyticsPolicy";

export type TimeWindow = { start: number; end: number };
export type ChartMetric = "powerKw" | "energyKWh" | "peakKw";
export const minimumWindowMs = 1000;
export const maximumWindowMs = 366 * 86400000;

export function sameWindow(a: TimeWindow | null, b: TimeWindow | null) {
  return a === b || !!a && !!b && a.start === b.start && a.end === b.end;
}

export function boundedWindow(window: TimeWindow, now: number): TimeWindow {
  if (![window.start, window.end, now].every(Number.isFinite) || window.end <= window.start) {
    throw new Error("Choose a valid start before the end.");
  }
  const duration = Math.min(maximumWindowMs, Math.max(minimumWindowMs, window.end - window.start));
  const end = Math.round(Math.min(now, Math.max(duration, window.end)));
  return { start: end - Math.round(duration), end };
}

export function zoomWindow(window: TimeWindow, factor: number, anchor = .5, now = Date.now()) {
  const fraction = Math.max(0, Math.min(1, anchor));
  const duration = Math.min(maximumWindowMs, Math.max(minimumWindowMs, (window.end - window.start) * factor));
  const center = window.start + (window.end - window.start) * fraction;
  return boundedWindow({ start: center - duration * fraction, end: center + duration * (1 - fraction) }, now);
}

export function panWindow(window: TimeWindow, offset: number, now = Date.now()) {
  return boundedWindow({ start: window.start + offset, end: window.end + offset }, now);
}

export function chooseResolution(window: TimeWindow, preferred?: Resolution): Resolution {
  const seconds = (window.end - window.start) / 1000;
  const result = (Object.keys(resolutions) as Resolution[]).find(resolution =>
    (!preferred || resolutions[resolution] >= resolutions[preferred]) &&
    Math.ceil(seconds / resolutions[resolution]) + 2 <= maxPoints);
  if (!result) throw new Error("Choose a shorter time range.");
  return result;
}

export type NavigationState = { window: TimeWindow | null; home: TimeWindow | null };
export const initialNavigation: NavigationState = { window: null, home: null };
export function exploreWindow(state: NavigationState, window: TimeWindow, home: TimeWindow): NavigationState {
  return sameWindow(state.window, window) ? state : { window, home: state.home ?? home };
}

export function bucketAtTime(buckets: AnalyticsBucket[], timestamp: number): AnalyticsBucket | null {
  let low = 0, high = buckets.length - 1;
  while (low <= high) {
    const mid = (low + high) >>> 1;
    const bucket = buckets[mid];
    if (timestamp < Date.parse(bucket.start)) high = mid - 1;
    else if (timestamp >= Date.parse(bucket.end)) low = mid + 1;
    else return bucket;
  }
  return null;
}

export function displayedReading(bucket: AnalyticsBucket, metric: ChartMetric): number | null {
  return metric === "energyKWh" && bucket.pulseCount === 0 ? null : bucket[metric];
}

export function chartCsv(data: AnalyticsData, metric: ChartMetric) {
  const local = (iso: string) => new Intl.DateTimeFormat("sv-SE", {
    timeZone: data.timezone, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  }).format(new Date(iso));
  const cell = (value: string | number | null) => {
    let text = value == null ? "" : String(value);
    if (typeof value === "string" && /^[=+\-@\t\r]/.test(text.trimStart())) text = "'" + text;
    return `"${text.replaceAll('"', '""')}"`;
  };
  const header = ["device_id", "metric", "resolution", "timezone", "bucket_start_utc", "bucket_end_utc",
    "bucket_start_local", "bucket_end_local", "availability", "displayed_value", "unit",
    "bucket_average_kw", "peak_interval_kw", "recorded_energy_kwh", "interval_energy_kwh",
    "pulse_count", "interval_coverage", "shortest_interval_seconds", "first_pulse_utc"];
  const rows = data.buckets.map(bucket => {
    const reading = displayedReading(bucket, metric);
    return [data.deviceId, metric, data.resolution, data.timezone, bucket.start, bucket.end,
      local(bucket.start), local(bucket.end), reading === null ? "unavailable" : "available", reading,
      metric === "energyKWh" ? "kWh" : "kW", bucket.powerKw, bucket.peakKw, bucket.energyKWh,
      bucket.intervalEnergyKWh, bucket.pulseCount, bucket.coverage, bucket.intervalSeconds, bucket.firstPulseAt];
  });
  return [header, ...rows].map(row => row.map(cell).join(",")).join("\r\n") + "\r\n";
}
