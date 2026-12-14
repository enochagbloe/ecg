"use client";

import { memo, useId, useMemo, useState } from "react";
import { Area, Bar, CartesianGrid, ComposedChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { AnalyticsData, AnalyticsBucket } from "../../server/services/analyticsService";
import { bucketAtTime, displayedReading, type ChartMetric, type TimeWindow } from "./chartNavigation";
import { ChartInteractions } from "./ChartInteractions";

type Point = AnalyticsBucket & { timestamp: number; reading: number | null };
const numeric = (n: number | null, digits = 3) => n == null ? "Unavailable" : n.toLocaleString(undefined, { maximumFractionDigits: digits });

export const ConsumptionChart = memo(function ConsumptionChart({ data, metric, timezone, loading, window, onNavigate, onReset, onShowEnergy }: {
  data: AnalyticsData | null; metric: ChartMetric; timezone: string; loading: boolean;
  window: TimeWindow | null; onNavigate: (window: TimeWindow) => void; onReset: () => void; onShowEnergy: () => void;
}) {
  const gradientId = useId().replace(/:/g, "");
  const [preview, setPreview] = useState<TimeWindow | null>(null);
  const [pinned, setPinned] = useState<AnalyticsBucket | null>(null);
  const energy = metric === "energyKWh";
  const range = preview ?? window;
  const points = useMemo<Point[]>(() => (data?.buckets || []).flatMap(bucket => {
    const point = { ...bucket, timestamp: Date.parse(bucket.start), reading: displayedReading(bucket, metric) };
    // Bucket boundaries describe extent, never additional measured samples.
    return metric === "energyKWh" ? [{ ...point, timestamp: (Date.parse(bucket.start) + Date.parse(bucket.end)) / 2 }]
      : [point, { ...point, timestamp: Date.parse(bucket.end) }];
  }), [data, metric]);
  const observed = points.filter(point => point.reading !== null);
  const hasPulses = data?.buckets.some(bucket => bucket.pulseCount > 0);
  const peak = observed.length ? Math.max(...observed.map(point => point.reading!)) : null;
  const formatTick = (value: number) => new Intl.DateTimeFormat(undefined, { timeZone: timezone,
    ...(range && range.end - range.start >= 2 * 86400000 ? { month: "short", day: "numeric" }
      : { hour: "2-digit", minute: "2-digit", ...(data?.resolution === "seconds" ? { second: "2-digit" } : {}) }),
  }).format(new Date(value));
  const pin = (timestamp: number) => {
    if (!loading) setPinned(bucketAtTime(data?.buckets || [], Math.min(timestamp, (range?.end ?? timestamp) - 1)));
  };

  return <>
    <div className={`consumption-chart chart-explorer-plot ${loading ? "is-loading" : ""}`} aria-busy={loading}
      aria-label={`${energy ? "Recorded energy in kWh" : metric === "peakKw" ? "Peak interval estimates in kW" : "Bucket-average load in kW"}. Arrow keys inspect readings; drag selects time; Shift-drag pans; Ctrl or Command-wheel zooms.`}>
        <span className="chart-axis-title">{energy ? "Energy per bucket (kWh)" : "Electrical load (kW)"}</span>
        {range ? <ResponsiveContainer width="100%" height="100%" minWidth={0}>
        <ComposedChart data={points} margin={{ top: 32, right: 24, left: 6, bottom: 14 }} accessibilityLayer>
          <defs><linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="var(--chart-color)" stopOpacity={.3} /><stop offset="95%" stopColor="var(--chart-color)" stopOpacity={.025} /></linearGradient></defs>
          <CartesianGrid vertical={false} stroke="var(--chart-grid)" strokeDasharray="3 6" />
          <XAxis dataKey="timestamp" type="number" domain={[range.start, range.end]} allowDataOverflow scale="time" tickFormatter={formatTick}
            tick={{ fill: "var(--muted)", fontSize: 12 }} axisLine={false} tickLine={false} minTickGap={65} tickMargin={12} />
          <YAxis domain={[0, "auto"]} tick={{ fill: "var(--muted)", fontSize: 12 }} axisLine={false} tickLine={false} width={66}
              tickFormatter={value => Number(value).toLocaleString(undefined, { maximumFractionDigits: 3 })} />
          <Tooltip filterNull={false} isAnimationActive={false} cursor={{ stroke: "var(--chart-color)", strokeWidth: 1, strokeDasharray: "4 4" }}
            content={({ active, payload }) => {
              const point = payload?.[0]?.payload as Point | undefined;
              return active && point && !loading ? <ReadingDetails bucket={point} metric={metric} timezone={timezone} deviceId={data?.deviceId || ""} /> : null;
            }} />
          {peak !== null && <ReferenceLine y={peak} stroke="var(--chart-color)" strokeOpacity={.4} strokeDasharray="4 6"
            label={{ value: `${energy ? "Highest bucket" : "Peak"} ${numeric(peak)} ${energy ? "kWh" : "kW"}`, position: "insideTopRight", fill: "var(--muted)", fontSize: 11 }} />}
          {energy ? <Bar dataKey="reading" name="Recorded energy" fill="var(--chart-color)" radius={[3, 3, 0, 0]} maxBarSize={40} isAnimationActive={false} />
            : <Area dataKey="reading" name={metric === "peakKw" ? "Peak interval estimate" : "Bucket-average load"} type="stepAfter" stroke="var(--chart-color)" strokeWidth={2.2} fill={`url(#${gradientId})`}
              connectNulls={false} dot={false} activeDot={{ r: 4, fill: "var(--chart-color)", stroke: "var(--panel)", strokeWidth: 3 }} isAnimationActive={false} />}
          {pinned && <ReferenceLine x={(Date.parse(pinned.start) + Date.parse(pinned.end)) / 2} stroke="var(--chart-color)" strokeDasharray="3 3" />}
          <ChartInteractions window={range} onNavigate={onNavigate} onReset={onReset} onPreview={setPreview} onPin={pin} />
        </ComposedChart>
      </ResponsiveContainer> : <div className="chart-loading" role="status"><div className="chart-loading-grid" /><span>{loading ? "Loading recorded consumption…" : "Choose start and end dates to explore your readings."}</span></div>}
      {range && !loading && !observed.length && <div className="chart-empty-overlay">
        <h3>{hasPulses ? "Recorded energy is available" : "No readings in this window"}</h3>
        <p>{hasPulses ? "Interval coverage is insufficient for this power estimate. Missing load is never replaced with zero." : "Move through time or choose another period. Missing readings remain gaps."}</p>
        {hasPulses && !energy && <button className="secondary-button" type="button" onClick={onShowEnergy}>View recorded energy</button>}
      </div>}
    </div>
    <div className="chart-gesture-guide"><span>Drag to zoom · Shift-drag to pan · Ctrl/⌘ + wheel to zoom · Double-click to reset</span><span>Tap or click to pin · Two-finger pinch where supported</span></div>
    {pinned && <aside className="pinned-reading" aria-label="Pinned reading">
      <div className="pinned-reading-heading"><strong>Pinned reading</strong><button type="button" className="chart-tool" onClick={() => setPinned(null)} aria-label="Dismiss pinned reading">Dismiss ×</button></div>
      <ReadingDetails bucket={pinned} metric={metric} timezone={timezone} deviceId={data?.deviceId || ""} pinned />
    </aside>}
  </>;
});

function ReadingDetails({ bucket: bucket, metric, timezone, deviceId, pinned = false }: {
  bucket: AnalyticsBucket; metric: ChartMetric; timezone: string; deviceId: string; pinned?: boolean;
}) {
  const date = new Intl.DateTimeFormat(undefined, { timeZone: timezone, dateStyle: "medium", timeStyle: "long" });
  const value = displayedReading(bucket, metric);
  return <div className={`consumption-tooltip ${pinned ? "is-pinned" : ""}`} role={pinned ? undefined : "status"} aria-live={pinned ? undefined : "polite"}>
    <div className="tooltip-date">{date.format(new Date(bucket.start))}<span>to {date.format(new Date(bucket.end))}</span></div>
    <strong>{numeric(value, metric === "energyKWh" ? 6 : 3)} {value !== null && <small>{metric === "energyKWh" ? "kWh" : "kW"}</small>}</strong>
    <span className={`reading-availability ${value === null ? "unavailable" : ""}`}>{value === null ? "Unavailable for this metric" : "Available recorded reading"}</span>
    <dl><div><dt>Bucket-average load</dt><dd>{numeric(bucket.powerKw)} kW</dd></div><div><dt>Peak interval estimate</dt><dd>{numeric(bucket.peakKw)} kW</dd></div>
      <div><dt>Recorded energy</dt><dd>{numeric(bucket.energyKWh, 6)} kWh</dd></div><div><dt>Pulses</dt><dd>{bucket.pulseCount}</dd></div>
      <div><dt>Shortest interval</dt><dd>{numeric(bucket.intervalSeconds)} s</dd></div><div><dt>Interval coverage</dt><dd>{Math.round(bucket.coverage * 100)}%</dd></div></dl>
    <footer>{deviceId} · {timezone}<span>Bucket UTC: {bucket.start} — {bucket.end}</span>{bucket.firstPulseAt && <span>First measured pulse: {bucket.firstPulseAt}</span>}<span>Power is an interval estimate or bucket average, not instantaneous load.</span></footer>
  </div>;
}
