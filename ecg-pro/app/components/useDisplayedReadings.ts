"use client";
import { useEffect, useState } from "react";
import { dashboardFetch } from "./dashboardFetch";
import type { PulseData } from "./meterUpdates";

type Snapshot = { deviceId: string; current: { pulseCount: number; energyKWh: number; lastPulseAt: string | null } | null };
// Reset affects the existing display only. Lifetime Socket.io events and firmware
// ACKs retain their original sequence/total semantics and cannot overwrite this view.
export function useDisplayedReadings(deviceId: string, lifetime: PulseData | null) {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null), [error, setError] = useState("");
  useEffect(() => {
    let revision = 0, active = true;
    const controller = new AbortController();
    async function load() {
      const token = ++revision;
      try {
        const response = await dashboardFetch(`/api/v1/devices/${encodeURIComponent(deviceId)}/measurement-sessions`, { cache: "no-store", signal: controller.signal });
        if (!response.ok) throw Error(`Unable to load readings (HTTP ${response.status})`);
        const value: Snapshot = await response.json();
        if (active && token === revision) { setSnapshot(value); setError(""); }
      } catch (e) { if (active && token === revision && !controller.signal.aborted) setError(e instanceof Error ? e.message : "Unable to load readings"); }
    }
    void load(); const timer = setInterval(() => void load(), 5000);
    const refresh = () => void load(); window.addEventListener("gridlora-readings-reset", refresh);
    return () => { active = false; revision++; controller.abort(); clearInterval(timer); window.removeEventListener("gridlora-readings-reset", refresh); };
  }, [deviceId]);
  const scoped = snapshot?.deviceId === deviceId ? snapshot : null;
  return { error, data: !scoped ? null : scoped.current ? {
    pulseCount: scoped.current.pulseCount, energyKWh: scoped.current.energyKWh, timestamp: scoped.current.lastPulseAt,
  } : lifetime };
}
