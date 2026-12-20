"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { io } from "socket.io-client";
import type { AnalyticsData } from "../../server/services/analyticsService";
import { zonedInputToUtc } from "../../server/services/analyticsPolicy";
import { createAnalyticsRefreshQueue } from "./analyticsRefreshQueue";
import { dashboardFetch } from "./dashboardFetch";
import { boundedWindow, chooseResolution, exploreWindow, initialNavigation, type TimeWindow } from "./chartNavigation";

export const periods = { Live: 300, "Last 15 minutes": 900, "Last hour": 3600, "Last 24 hours": 86400, "Last 7 days": 604800, "Last 30 days": 2592000, Custom: 0 };
export const steps = { seconds: 1, minutes: 60, hours: 3600, days: 86400 };
export type Resolution = keyof typeof steps;

export function useConsumptionAnalytics(deviceId: string) {
  const [period, choosePeriod] = useState<keyof typeof periods>("Last 24 hours");
  const [resolution, chooseRequestedResolution] = useState<Resolution>("minutes");
  const [automatic, setAutomatic] = useState(false);
  const [timezone, setTimezone] = useState("Africa/Accra");
  const [start, chooseStart] = useState("");
  const [end, chooseEnd] = useState("");
  const [navigation, setNavigation] = useState(initialNavigation);
  const [loadedWindow, setLoadedWindow] = useState<TimeWindow | null>(null);
  const [loadedIdentity, setLoadedIdentity] = useState("");
  const [tick, setTick] = useState(0);
  const [data, setData] = useState<AnalyticsData | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [connected, setConnected] = useState(false);
  const fetching = useRef(false);
  const snapshotIdentity = useRef("");
  const historical = navigation.window !== null || period === "Custom";
  const queryIdentity = JSON.stringify([deviceId, period, resolution, automatic, start, end, timezone, navigation.window]);
  const historicalRef = useRef(historical);
  const cache = useRef(new Map<string, { data: AnalyticsData; time: number }>());
  useEffect(() => { historicalRef.current = historical; }, [historical]);

  useEffect(() => {
    const queue = createAnalyticsRefreshQueue(() => setTick(t => t + 1), () => fetching.current, () => historicalRef.current);
    const refresh = queue.refresh;
    const socket = io({ transports: ["websocket"], withCredentials: true });
    socket.on("connect", () => { setConnected(true); refresh(); });
    socket.on("disconnect", () => setConnected(false));
    socket.on("connect_error", () => setConnected(false));
    socket.on("pulseData", (event: { deviceId: string }) => {
      if (event.deviceId !== deviceId) return;
      cache.current.clear(); // Historical views stay fixed; future visits reconcile replay.
      refresh();
    });
    socket.on("deviceReset", (event: { deviceId: string }) => {
      if (event.deviceId !== deviceId) return;
      cache.current.clear();
      refresh(true); // Reconcile data without moving a historical window.
    });
    const polling = setInterval(refresh, 15000);
    return () => { socket.disconnect(); clearInterval(polling); queue.dispose(); };
  }, [deviceId]);

  useEffect(() => {
    const controller = new AbortController();
    const load = async () => {
      fetching.current = true;
      // Pulse/poll refreshes keep the settled chart interactive and fully visible.
      setLoading(snapshotIdentity.current !== queryIdentity);
      try {
        if (period === "Custom" && !navigation.window && (!start || !end)) {
          setData(null); setLoadedWindow(null); return;
        }
        let window = navigation.window;
        if (!window) {
          const finish = period === "Custom" ? Date.parse(zonedInputToUtc(end, timezone)) : Date.now();
          const begin = period === "Custom" ? Date.parse(zonedInputToUtc(start, timezone)) : finish - periods[period] * 1000;
          window = { start: begin, end: finish };
        }
        const duration = window.end - window.start;
        if (!(duration > 0) || duration > 366 * 86400000 || window.end > Date.now() + 60000) {
          throw new Error("Choose a start before the end, within 366 days and no later than now.");
        }
        const effective = chooseResolution(window, automatic ? undefined : resolution);
        const params = new URLSearchParams({ start: new Date(window.start).toISOString(), end: new Date(window.end).toISOString(), resolution: effective, timezone });
        const key = `${deviceId}?${params}`;
        const cached = historical ? cache.current.get(key) : undefined;
        let result = cached && Date.now() - cached.time < 30000 ? cached.data : undefined;
        if (!result) {
          const response = await dashboardFetch(`/api/v1/devices/${encodeURIComponent(deviceId)}/analytics?${params}`, {
            cache: "no-store", credentials: "same-origin", signal: controller.signal,
          });
          const body = await response.json();
          if (!response.ok) throw new Error(body.error || "Unable to load analytics.");
          result = body as AnalyticsData;
          if (!controller.signal.aborted && historical) {
            if (cache.current.size >= 6) cache.current.delete(cache.current.keys().next().value!);
            cache.current.set(key, { data: result, time: Date.now() });
          }
        }
        if (!controller.signal.aborted) {
          snapshotIdentity.current = queryIdentity;
          setData(result); setLoadedWindow(window); setError("");
        }
      } catch (e) {
        if (!controller.signal.aborted) {
          setError(e instanceof Error ? e.message : "Unable to load analytics.");
          if (snapshotIdentity.current !== queryIdentity) setData(null);
        }
      } finally {
        if (!controller.signal.aborted) { fetching.current = false; setLoading(false); setLoadedIdentity(queryIdentity); }
      }
    };
    // Gestures and date edits settle before a request. Changing metric/fullscreen
    // never changes this effect's dependencies or triggers another API call.
    const timer = setTimeout(() => { void load(); }, 250);
    return () => { clearTimeout(timer); controller.abort(); fetching.current = false; };
  }, [deviceId, period, resolution, automatic, start, end, timezone, navigation.window, tick, historical, queryIdentity]);

  const navigate = useCallback((window: TimeWindow) => {
    const next = boundedWindow(window, Date.now());
    setAutomatic(true);
    setNavigation(current => exploreWindow(current, next, loadedWindow ?? next));
  }, [loadedWindow]);
  const resetZoom = () => { setNavigation(initialNavigation); setAutomatic(false); };
  const setPeriod = (next: keyof typeof periods) => { choosePeriod(next); resetZoom(); };
  const setResolution = (next: Resolution) => { chooseRequestedResolution(next); setAutomatic(false); };
  const setStart = (value: string) => { chooseStart(value); setNavigation(initialNavigation); };
  const setEnd = (value: string) => { chooseEnd(value); setNavigation(initialNavigation); };
  const latest = () => { resetZoom(); if (period === "Custom") choosePeriod("Last 24 hours"); };
  const live = () => { choosePeriod("Live"); setNavigation(initialNavigation); setAutomatic(true); };
  const refresh = () => { cache.current.clear(); setTick(t => t + 1); };
  return { period, setPeriod, resolution, setResolution, timezone, setTimezone, start, setStart, end, setEnd,
    data, error, loading: loading || loadedIdentity !== queryIdentity, connected, refresh, navigate, resetZoom, latest, live, historical, automatic,
    window: navigation.window ?? loadedWindow, loadedWindow, exploring: navigation.window !== null };
}
