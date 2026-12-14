"use client";

import { useEffect, useRef, useState } from "react";
import type { AnalyticsData } from "../../server/services/analyticsService";
import { zonedInputToUtc } from "../../server/services/analyticsPolicy";
import { chartCsv, chooseResolution, type ChartMetric, type TimeWindow } from "./chartNavigation";
import { dashboardFetch } from "./dashboardFetch";
import { DashboardIcon } from "./DashboardIcon";

function localInput(timestamp: number, timezone: string) {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).formatToParts(timestamp);
  const part = (name: string) => parts.find(p => p.type === name)?.value;
  return `${part("year")}-${part("month")}-${part("day")}T${part("hour")}:${part("minute")}:${part("second")}`;
}

export function ChartExport({ deviceId, timezone, metric, window, data, ready }: {
  deviceId: string; timezone: string; metric: ChartMetric; window: TimeWindow | null; data: AnalyticsData | null; ready: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => { request.current?.abort(); }, []);
  const download = (snapshot: AnalyticsData) => {
    const url = URL.createObjectURL(new Blob(["\uFEFF", chartCsv(snapshot, metric)], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    const stamp = (value: string) => value.replaceAll(":", "-");
    link.download = `GridLoRa-${deviceId.replace(/[^a-z0-9_-]/gi, "_")}-${metric}-${snapshot.resolution}-${stamp(snapshot.buckets[0]?.start || "empty")}-to-${stamp(snapshot.buckets.at(-1)?.end || "empty")}.csv`;
    document.body.appendChild(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setMessage(`CSV prepared: ${snapshot.buckets.length.toLocaleString()} buckets at ${snapshot.resolution} resolution · ${snapshot.timezone}.`);
  };
  const exportRange = async () => {
    setError(""); setMessage("");
    try {
      const range = { start: Date.parse(zonedInputToUtc(start, timezone)), end: Date.parse(zonedInputToUtc(end, timezone)) };
      if (!(range.end > range.start) || range.end - range.start > 366 * 86400000 || range.end > Date.now()) {
        throw new Error("Choose a start before the end, no later than now, spanning at most 366 days.");
      }
      const resolution = chooseResolution(range);
      setBusy(true);
      const controller = new AbortController(); request.current = controller;
      const params = new URLSearchParams({ start: new Date(range.start).toISOString(), end: new Date(range.end).toISOString(), resolution, timezone });
      const response = await dashboardFetch(`/api/v1/devices/${encodeURIComponent(deviceId)}/analytics?${params}`, {
        cache: "no-store", credentials: "same-origin", signal: controller.signal,
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "Unable to export this period. Please try again.");
      if (!controller.signal.aborted) download(body as AnalyticsData);
    } catch (failure) {
      if (!(failure instanceof Error && failure.name === "AbortError")) setError(failure instanceof Error ? failure.message : "Unable to export readings.");
    } finally { setBusy(false); }
  };
  return <div className="chart-export-control">
    <button className="chart-tool" type="button" aria-expanded={open} aria-controls="chart-export-options" onClick={() => {
      if (!open) {
        if (window) { setStart(localInput(window.start, timezone)); setEnd(localInput(window.end, timezone)); }
        setMessage(""); setError("");
      }
      setOpen(!open);
    }}><DashboardIcon name="download" />Export CSV</button>
    {open && <form id="chart-export-options" className="chart-export-options" onSubmit={event => { event.preventDefault(); void exportRange(); }}>
      <strong>Choose your export period</strong>
      <p>Times use {timezone}. Exporting does not change your graph.</p>
      <label>Export start<input type="datetime-local" step="1" required value={start} disabled={busy} onChange={event => setStart(event.target.value)} /></label>
      <label>Export end<input type="datetime-local" step="1" required value={end} disabled={busy} onChange={event => setEnd(event.target.value)} /></label>
      <p>Uses the finest available resolution within the chart limit. Missing measurements remain blank. Start is included; end is excluded.</p>
      <button className="chart-tool" type="submit" disabled={busy}>{busy ? "Preparing export…" : "Download selected period"}</button>
      <button className="chart-tool" type="button" disabled={busy || !ready} onClick={() => { if (data && ready) { setError(""); download(data); } }}>Download displayed graph</button>
      {error && <p role="alert">{error}</p>}
      {message && <p role="status">{message}</p>}
    </form>}
  </div>;
}
