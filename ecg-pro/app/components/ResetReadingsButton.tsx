"use client";
import { useRef, useState } from "react";
import { dashboardFetch } from "./dashboardFetch";

export default function ResetReadingsButton({ deviceId }: { deviceId: string }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), [notice, setNotice] = useState("");
  const requestId = useRef<string | null>(null);
  async function reset() {
    if (!window.confirm("Reset the displayed pulse and energy readings to zero? Your account and previous usage will stay saved.")) return;
    setBusy(true); setError(""); setNotice("");
    requestId.current ??= crypto.randomUUID();
    try {
      const response = await dashboardFetch(`/api/v1/devices/${encodeURIComponent(deviceId)}/measurement-sessions`, {
        method: "POST", headers: { "Content-Type": "application/json", "X-GridLoRa-Start-Fresh": "true" },
        body: JSON.stringify({ requestId: requestId.current, label: "Readings reset", confirm: true }),
      });
      const result = await response.json();
      if (!response.ok) throw Error(result.error || "Unable to reset readings");
      requestId.current = null; setNotice("Readings reset to zero. Previous usage is saved.");
      window.dispatchEvent(new Event("gridlora-readings-reset"));
    } catch (e) { setError(e instanceof Error ? e.message : "Unable to reset readings"); }
    finally { setBusy(false); }
  }
  return <>
    <button type="button" className="secondary-button" disabled={busy} onClick={() => void reset()}>{busy ? "Resettingâ€¦" : "Reset readings to zero"}</button>
    {error && <p role="alert" className="analytics-error">{error}</p>}
    {notice && <p role="status" className="settings-notice">{notice}</p>}
  </>;
}
