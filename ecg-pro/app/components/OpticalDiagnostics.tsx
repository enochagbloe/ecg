"use client";
import { dashboardFetch } from "./dashboardFetch";


import { useEffect, useMemo, useState } from "react";
import { io } from "socket.io-client";

import type { OpticalDiagnostic as OpticalLog } from "../../server/services/opticalDiagnosticService";
import OpticalSignalTrace from "./OpticalSignalTrace";
import { diagnosticExplanation } from "./opticalDiagnosticView";

export default function OpticalDiagnostics({ deviceId }: { deviceId: string }) {
  const [logs, setLogs] = useState<OpticalLog[]>([]);
  const [error, setError] = useState("");
  const [connected, setConnected] = useState(false);
  const [clock, setClock] = useState(Date.now());
  useEffect(() => { const timer=setInterval(()=>setClock(Date.now()),1000); return ()=>clearInterval(timer); },[]);

  useEffect(() => {
    let mounted = true;
    const controller = new AbortController();
    const apply = (entry: OpticalLog) => {
      if (!mounted || entry.deviceId !== deviceId) return;
      setLogs((current) => {
        if (current.some((item) => item.receivedAt === entry.receivedAt)) return current;
        return [...current, entry].sort((a, b) => a.receivedAt.localeCompare(b.receivedAt)).slice(-60);
      });
    };
    const load = async () => {
      try {
        const response = await dashboardFetch(`/api/v1/devices/${encodeURIComponent(deviceId)}/diagnostics`, {
          credentials: "same-origin",
          cache: "no-store",
          signal: controller.signal,
        });
        if (!response.ok) throw new Error(`Diagnostics unavailable (HTTP ${response.status})`);
        const data: { logs: OpticalLog[] } = await response.json();
        if (mounted) {
          setLogs((current) => {
            const map = new Map([...data.logs, ...current].map((entry) => [entry.receivedAt, entry]));
            return [...map.values()].sort((a, b) => a.receivedAt.localeCompare(b.receivedAt)).slice(-60);
          });
          setError("");
        }
      } catch (caught) {
        if (mounted && !controller.signal.aborted) setError(caught instanceof Error ? caught.message : "Diagnostics unavailable");
      }
    };
    const socket = io({ transports: ["websocket"], withCredentials: true });
    socket.on("connect", () => { setConnected(true); void load(); });
    socket.on("disconnect", () => setConnected(false));
    socket.on("connect_error", () => setConnected(false));
    socket.on("opticalDiagnostic", apply);
    void load();
    return () => { mounted = false; controller.abort(); socket.disconnect(); };
  }, [deviceId]);

  const latest = logs.at(-1);
  const stale = latest && clock-Date.parse(latest.receivedAt)>15000;
  const window = useMemo(() => logs.slice(-12).reverse(), [logs]);
  return (
    <section className="mt-8 rounded-xl border border-slate-200 bg-slate-50 p-4 text-slate-900 sm:p-6">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">Optical sensor diagnostics</h2>
          <p className="text-xs text-slate-600">
            TEPT4400 • {deviceId} • last 60 reports (server memory only)
          </p>
        </div>
        <span className="rounded-full bg-slate-200 px-3 py-1 text-xs">
          {connected ? "Live feed connected" : "Live feed disconnected"}
        </span>
      </div>
      {error && <p role="alert" className="mb-3 text-sm text-amber-800">{error}</p>}
      {latest ? (
        <>
          <div className="mb-3 flex flex-wrap gap-2 text-xs">
            <span className="rounded bg-white px-2 py-1">{latest.diagnosticOnly ? "DIAGNOSTIC ONLY — no pulse uploads" : "LIVE COUNTING"}</span>
            <span className="rounded bg-white px-2 py-1">Received {new Date(latest.receivedAt).toLocaleTimeString()}</span>
          </div>
          {latest.delivery && (
            <div role="status" aria-live="polite" className="mb-4 rounded-lg border border-slate-300 bg-white p-3 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100">
              <h3 className="font-semibold">Firmware update and pulse delivery</h3>
              <p>Installed build: {latest.delivery.firmwareBuild} · Update: {latest.delivery.otaState.replaceAll("-", " ")}</p>
              {Boolean(latest.delivery.otaTarget) && <p>Target build: {latest.delivery.otaTarget} · Download: {latest.delivery.otaProgress ?? 0}%</p>}
              {latest.delivery.otaState === "downloading" && <progress aria-label="Firmware download" max={100} value={latest.delivery.otaProgress ?? 0} className="mt-2 w-full" />}
              <p>Pending saved pulses: {(BigInt(latest.delivery.head) - BigInt(latest.delivery.ack)).toString()} · Buffered: {latest.delivery.ram} · Dropped this boot: {latest.delivery.captureDrops}</p>
              <p>Storage: {Math.ceil(latest.delivery.flashUsed / 1024)} / {Math.floor(latest.delivery.flashTotal / 1024)} KB · {latest.delivery.halted ? "Sync halted" : latest.delivery.storageBlocked ? "Storage blocked" : "Storage ready"}</p>
              {latest.delivery.otaState === "ready-waiting-quiet" && <p className="mt-2">Download verified. Counting continues. Restart waits for 60 seconds without pulses and all pending uploads to finish.</p>}
              <p className="mt-2 text-xs">A firmware restart interrupts optical sampling. A stale report does not confirm update completion; wait for a fresh report with the target build.</p>
            </div>
          )}
          {stale && <p role="status" className="mb-4 rounded border border-amber-300 bg-amber-50 p-3 text-sm">No fresh sensor report for {Math.floor((clock-Date.parse(latest.receivedAt))/1000)} seconds. These are saved readings, not current light levels.</p>}
          <p className="mb-4 rounded border border-blue-200 bg-blue-50 p-3 text-sm" role="status">{diagnosticExplanation(latest)}</p>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              ["Last ADC sample", latest.currentAdc ?? "Firmware update needed"],
              ["ADC range / 5s", `${latest.minimum} - ${latest.maximum}`],
              ["Signal above baseline", latest.currentDelta ?? "Not reported"],
              ["Peak above baseline", latest.peakDelta],
              ["Ambient baseline", latest.baseline],
              ["ON threshold", `${latest.baseline + latest.onDelta} (+${latest.onDelta})`],
              ["OFF threshold", `${latest.baseline + latest.offDelta} (+${latest.offDelta})`],
              ["Detector ready", latest.armed ? "Armed" : "Measuring / rearming"],
              ["Accepted / 5s", latest.detected],
              ["Candidates / 5s", latest.candidates],
              ["Short or weak / 5s", latest.shortRejected],
              ["Too long / 5s", latest.longRejected],
              ["Too short in width", latest.widthRejected ?? "Not reported"],
              ["Insufficient light evidence", latest.evidenceRejected ?? "Not reported"],
              ["Cancelled by sampling gap", latest.gapRejected ?? "Not reported"],
              ["Longest sample gap (ms)", latest.maxGapMs ?? "Not reported"],
              ["Samples at / above ON", latest.aboveOnSamples ?? "Not reported"],
              ["Samples at / below OFF", latest.belowOffSamples ?? "Not reported"],
              ["Capture queue drops", latest.queueDrops],
              ["ADC samples / 5s", latest.samples],
              ["Saturated samples", latest.saturatedSamples],
            ].map(([name, value]) => (
              <div key={name} className="rounded-lg border border-slate-200 bg-white p-3">
                <p className="text-xs text-slate-500">{name}</p>
                <p className="mt-1 text-xl font-semibold">{value}</p>
              </div>
            ))}
          </div>
          <p className="mt-3 text-xs text-slate-600">ADC counts describe the electrical light signal, not lux. Crossing ON starts a candidate only when armed; width, sustained-light evidence and stable darkness also determine acceptance. Rejection condition counters can overlap.</p>
          <OpticalSignalTrace report={latest} />
          <h3 className="mt-6 mb-2 text-sm font-semibold">Measured pulse durations (microseconds)</h3>
          {latest.widthSamples === undefined ? (
            <p className="mb-3 text-sm text-slate-500">Upload the pulse-width diagnostic firmware to see durations.</p>
          ) : (
            <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
              {[
                ["Last waveform", latest.widthSamples ? latest.lastWidthUs : "—"],
                ["Average waveform", latest.widthSamples ? latest.averageWidthUs : "—"],
                ["Shortest / longest", latest.widthSamples ? `${latest.minWidthUs}–${latest.maxWidthUs}` : "—"],
                ["Longest rejected short", latest.shortRejected ? latest.maxShortWidthUs : "—"],
              ].map(([name, value]) => (
                <div key={name} className="rounded-lg border border-slate-200 bg-white p-3">
                  <p className="text-xs text-slate-500">{name} (µs)</p>
                  <p className="mt-1 text-xl font-semibold">{value}</p>
                </div>
              ))}
            </div>
          )}
          <h3 className="mt-6 mb-2 text-sm font-semibold">Recent 5-second reports</h3>
          <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
            <table className="min-w-full text-left text-xs">
              <thead className="bg-slate-100">
                <tr>{["Received", "ADC range", "Baseline", "ON / OFF", "Peak delta", "Candidates", "Detected", "Short", "Width µs", "Long"].map((h) => <th key={h} className="px-3 py-2">{h}</th>)}</tr>
              </thead>
              <tbody>
                {window.map((row) => (
                  <tr key={row.receivedAt} className="border-t border-slate-100">
                    <td className="px-3 py-2 whitespace-nowrap">{new Date(row.receivedAt).toLocaleTimeString()}</td>
                    <td className="px-3 py-2">{row.minimum}–{row.maximum}</td>
                    <td className="px-3 py-2">{row.baseline}</td>
                    <td className="px-3 py-2">{row.baseline+row.onDelta} / {row.baseline+row.offDelta}</td>
                    <td className="px-3 py-2">{row.peakDelta}</td>
                    <td className="px-3 py-2">{row.candidates}</td>
                    <td className="px-3 py-2 font-semibold">{row.detected}</td>
                    <td className="px-3 py-2">{row.shortRejected}</td>
                    <td className="px-3 py-2">{row.widthSamples === undefined ? "—" : row.widthSamples ? `${row.minWidthUs}–${row.maxWidthUs}` : "none"}</td>
                    <td className="px-3 py-2">{row.longRejected}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : <p className="text-sm text-slate-600">No remote sensor reports yet. Connect the updated ESP32 to Wi-Fi to begin.</p>}
      <p className="mt-3 text-xs text-slate-500">
        Diagnostics never create electricity pulse events. During a pulse backlog, firmware may send snapshots every 60 seconds to prioritize consumption uploads. Each snapshot still covers a five-second sampling window. History is temporary and resets with the Render service.
      </p>
    </section>
  );
}
