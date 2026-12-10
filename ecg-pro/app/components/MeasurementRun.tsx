"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { dashboardFetch } from "./dashboardFetch";

type Run = { id: string; label: string; startedAt: string; pulseCount: number; energyKWh: number };
type Data = { current: Run | null; history: { id: string; label: string; startedAt: string }[] };
export default function MeasurementRun({ deviceId, allowReset = false }: { deviceId: string; allowReset?: boolean }) {
  const [data, setData] = useState<Data | null>(null), [error, setError] = useState(""),
    [label, setLabel] = useState("New measurement run"), [confirmed, setConfirmed] = useState(false),
    [busy, setBusy] = useState(false), [notice, setNotice] = useState("");
  const request = useRef<{ id: string; label: string } | null>(null);
  const generation = useRef(0);
  const url = `/api/v1/devices/${encodeURIComponent(deviceId)}/measurement-sessions`;
  const load = useCallback(async () => {
    const version = ++generation.current;
    try {
      const r = await dashboardFetch(url, { cache: "no-store" });
      if (!r.ok) throw Error(`Unable to load measurement run (HTTP ${r.status})`);
      const value: Data = await r.json();
      if (version === generation.current) { setData(value); setError(""); }
    } catch (e) { if (version === generation.current) setError(e instanceof Error ? e.message : "Unable to load measurement run"); }
  }, [url]);
  useEffect(() => {
    void load(); const timer = setInterval(() => void load(), 5000);
    const refresh = () => void load(); window.addEventListener("gridlora-run-changed", refresh);
    return () => { generation.current++; clearInterval(timer); window.removeEventListener("gridlora-run-changed", refresh); };
  }, [load]);
  async function start() {
    setBusy(true); setError(""); setNotice("");
    // Retain the identity after an ambiguous network failure; retry cannot reset twice.
    request.current ??= { id: crypto.randomUUID(), label: label.trim() };
    try {
      const r = await dashboardFetch(url, { method: "POST", headers: { "Content-Type": "application/json", "X-GridLoRa-Start-Fresh": "true" },
        body: JSON.stringify({ requestId: request.current.id, label: request.current.label, confirm: true }) });
      const result = await r.json(); if (!r.ok) throw Error(result.error || "Unable to start fresh");
      request.current = null; setConfirmed(false); setNotice("New run started. Its pulse and energy totals begin at zero; previous usage stays saved.");
      window.dispatchEvent(new Event("gridlora-run-changed")); await load();
    } catch (e) { setError(e instanceof Error ? e.message : "Unable to start fresh"); }
    finally { setBusy(false); }
  }
  return <section className="settings-card" aria-label="Current measurement run">
    <h2>{allowReset ? "Start fresh" : "Current measurement run"}</h2>
    {error && <p className="analytics-error" role="alert">{error}</p>}
    {notice && <p className="settings-notice" role="status">{notice}</p>}
    {data?.current ? <>
      <p><strong>{data.current.label}</strong> Â· Started {new Date(data.current.startedAt).toLocaleString(undefined, { timeZone: "Africa/Accra" })}</p>
      <dl><div><dt>Run pulses</dt><dd>{data.current.pulseCount.toLocaleString()}</dd></div>
        <div><dt>Run energy</dt><dd>{data.current.energyKWh.toFixed(6)} kWh</dd></div></dl>
    </> : <p>{data ? "No fresh run started. Lifetime readings remain available below." : "Loading measurement runâ€¦"}</p>}
    <p>Only flashes captured from the start of this run count here. Older queued uploads and historical charts remain saved. Readings refresh every five seconds.</p>
    {allowReset && <>
      <p>Start the dashboard count from zero while keeping your account, meter configuration and previous usage. The device's lifetime counter remains intact.</p>
      <form onSubmit={e => { e.preventDefault(); void start(); }}>
        <label htmlFor="run-label">Run name</label>
        <input id="run-label" required maxLength={120} value={label} disabled={busy} onChange={e => { setLabel(e.target.value); request.current = null; }} />
        <label className="settings-confirm"><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} />I want to start a new measurement run at zero.</label>
        <button className="secondary-button" disabled={busy || !confirmed || !label.trim()}>{busy ? "Startingâ€¦" : "Start fresh at zero"}</button>
      </form>
      {!!data?.history.length && <details><summary>Previous run starts</summary><ul>{data.history.map(s => <li key={s.id}>{s.label} Â· {new Date(s.startedAt).toLocaleString(undefined, { timeZone: "Africa/Accra" })}</li>)}</ul></details>}
    </>}
  </section>;
}
