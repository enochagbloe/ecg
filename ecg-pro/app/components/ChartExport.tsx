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
  return `${part("year")}-${part("month")}-${part("day")}T${part("hour")}:${part("minute")}:00`;
}

function readable(value: string) {
  if (!value) return "Choose a date and time";
  return new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "long", year: "numeric",
    hour: "numeric", minute: "2-digit", hour12: true }).format(new Date(`${value}Z`));
}

function ExportDateTime({ title, value, onChange, disabled }: {
  title: string; value: string; onChange: (value: string) => void; disabled: boolean;
}) {
  const [date = "", time = "00:00:00"] = value.split("T");
  const [hour, minute, second = "00"] = time.split(":");
  const h = Number(hour);
  const updateTime = (nextHour: number, nextMinute = minute) => { if (date) onChange(`${date}T${String(nextHour).padStart(2, "0")}:${nextMinute}:${second}`); };
  return <fieldset className="export-date-time" disabled={disabled}>
    <legend>{title}</legend>
    <label>Date<input type="date" required value={date} onChange={event => onChange(event.target.value ? `${event.target.value}T${time}` : "")} /></label>
    <div className="export-time-fields">
      <label>Hour<select aria-label={`${title} hour`} value={h % 12 || 12} onChange={event => updateTime(Number(event.target.value) % 12 + (h >= 12 ? 12 : 0))}>{Array.from({ length: 12 }, (_, i) => <option key={i + 1}>{i + 1}</option>)}</select></label>
      <label>Minute<select aria-label={`${title} minute`} value={minute} onChange={event => updateTime(h, event.target.value)}>{Array.from({ length: 60 }, (_, i) => String(i).padStart(2, "0")).map(m => <option key={m}>{m}</option>)}</select></label>
      <label>AM / PM<select aria-label={`${title} AM or PM`} value={h >= 12 ? "PM" : "AM"} onChange={event => updateTime(h % 12 + (event.target.value === "PM" ? 12 : 0))}><option>AM</option><option>PM</option></select></label>
    </div>
    <p className="export-readable-date">{readable(value)}</p>
  </fieldset>;
}

export function ChartExport({ deviceId, timezone, metric, window }: {
  deviceId: string; timezone: string; metric: ChartMetric; window: TimeWindow | null;
}) {
  const [open, setOpen] = useState(false);
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => { request.current?.abort(); }, []);
  useEffect(() => {
    if (open) dialog.current?.showModal();
    else dialog.current?.close();
  }, [open]);
  const close = () => { request.current?.abort(); setOpen(false); };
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
    <button className="chart-tool" type="button" aria-haspopup="dialog" aria-controls="chart-export-options" onClick={() => {
      if (!open) {
        const finish = window?.end ?? Date.now();
        setStart(localInput(window?.start ?? finish - 3600000, timezone)); setEnd(localInput(finish, timezone));
        setMessage(""); setError("");
      }
      setOpen(!open);
    }}><DashboardIcon name="download" />Export CSV</button>
    <dialog ref={dialog} id="chart-export-options" className="chart-export-dialog" aria-labelledby="export-title" onCancel={event => { event.preventDefault(); close(); }} onClose={() => setOpen(false)}>
    {open && <form onSubmit={event => { event.preventDefault(); void exportRange(); }}>
      <div className="export-dialog-heading"><div><h2 id="export-title">Download your readings</h2><p>Choose when your download should start and end.</p></div><button type="button" className="chart-tool" aria-label="Close export dialog" onClick={close}>×</button></div>
      <p className="export-timezone">Timezone: {timezone === "Africa/Accra" ? "Ghana time (GMT)" : timezone}</p>
      <div className="export-period-fields">
        <ExportDateTime title="From" value={start} onChange={setStart} disabled={busy} />
        <ExportDateTime title="To" value={end} onChange={setEnd} disabled={busy} />
      </div>
      <div className="export-dialog-actions"><button className="chart-tool" type="button" onClick={close}>Cancel</button><button className="chart-tool export-primary" type="submit" disabled={busy}>{busy ? "Preparing download…" : "Download CSV for Excel"}</button></div>
      {error && <p role="alert">{error}</p>}
      {message && <p role="status">{message}</p>}
    </form>}
    </dialog>
  </div>;
}
