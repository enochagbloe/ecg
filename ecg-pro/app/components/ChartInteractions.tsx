"use client";

import { useEffect, useRef, useState, type PointerEvent } from "react";
import { usePlotArea, ZIndexLayer } from "recharts";
import { boundedWindow, panWindow, zoomWindow, type TimeWindow } from "./chartNavigation";

export function ChartInteractions({ window, onNavigate, onReset, onPreview, onPin }: {
  window: TimeWindow; onNavigate: (window: TimeWindow) => void; onReset: () => void;
  onPreview: (window: TimeWindow | null) => void; onPin: (timestamp: number) => void;
}) {
  const plot = usePlotArea();
  const rect = useRef<SVGRectElement>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const drag = useRef<{ x: number; fraction: number; window: TimeWindow; pan: boolean; moved: boolean } | null>(null);
  const pinch = useRef<{ distance: number; window: TimeWindow; anchor: number } | null>(null);
  const preview = useRef<TimeWindow | null>(null);
  const wheel = useRef<{ window: TimeWindow; time: number } | null>(null);
  const [selection, setSelection] = useState<[number, number] | null>(null);
  const width = plot?.width;
  const height = plot?.height;

  useEffect(() => {
    const element = rect.current;
    if (!element) return;
    const listener = (event: WheelEvent) => {
      // Normal wheel/touchpad motion always scrolls the page. Zoom is intentional.
      if (!event.ctrlKey && !event.metaKey || !event.deltaY) return;
      event.preventDefault();
      const bounds = element.getBoundingClientRect();
      if (!bounds.width) return;
      const now = Date.now();
      const base = wheel.current && now - wheel.current.time < 350 ? wheel.current.window : window;
      const factor = Math.exp(Math.max(-.5, Math.min(.5, event.deltaY * .002)));
      const next = zoomWindow(base, factor, (event.clientX - bounds.left) / bounds.width, now);
      wheel.current = { window: next, time: now };
      onNavigate(next);
    };
    element.addEventListener("wheel", listener, { passive: false });
    return () => element.removeEventListener("wheel", listener);
  }, [window, onNavigate, width, height]);

  if (!plot || !plot.width || !plot.height) return null;
  const fraction = (event: PointerEvent<SVGRectElement>) => {
    const bounds = event.currentTarget.getBoundingClientRect();
    return Math.max(0, Math.min(1, (event.clientX - bounds.left) / bounds.width));
  };
  const showPreview = (next: TimeWindow | null) => { preview.current = next; onPreview(next); };
  const start = (event: PointerEvent<SVGRectElement>) => {
    if (event.button !== 0) return;
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    event.currentTarget.setPointerCapture(event.pointerId);
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      const bounds = event.currentTarget.getBoundingClientRect();
      pinch.current = { distance: Math.hypot(a.x - b.x, a.y - b.y), window,
        anchor: Math.max(0, Math.min(1, ((a.x + b.x) / 2 - bounds.left) / bounds.width)) };
      drag.current = null; setSelection(null);
    } else if (pointers.current.size === 1) {
      drag.current = { x: event.clientX, fraction: fraction(event), window, pan: event.shiftKey, moved: false };
    }
  };
  const move = (event: PointerEvent<SVGRectElement>) => {
    if (!pointers.current.has(event.pointerId)) return;
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pinch.current && pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      const distance = Math.hypot(a.x - b.x, a.y - b.y);
      if (distance > 8 && pinch.current.distance > 8) {
        showPreview(zoomWindow(pinch.current.window, pinch.current.distance / distance, pinch.current.anchor));
      }
      return;
    }
    const origin = drag.current;
    if (!origin || Math.abs(event.clientX - origin.x) < 6 && !origin.moved) return;
    origin.moved = true;
    if (origin.pan) {
      const bounds = event.currentTarget.getBoundingClientRect();
      showPreview(panWindow(origin.window, -(event.clientX - origin.x) / bounds.width * (origin.window.end - origin.window.start)));
    } else setSelection([origin.fraction, fraction(event)]);
  };
  const stop = (event: PointerEvent<SVGRectElement>, cancelled = false) => {
    const wasTracked = pointers.current.delete(event.pointerId);
    if (!wasTracked) return;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    const origin = drag.current;
    if (pinch.current) {
      if (!cancelled && preview.current) onNavigate(preview.current);
      pointers.current.clear();
    } else if (!cancelled && origin) {
      if (!origin.moved) onPin(origin.window.start + fraction(event) * (origin.window.end - origin.window.start));
      else if (origin.pan && preview.current) onNavigate(preview.current);
      else if (!origin.pan) {
        const a = origin.fraction, b = fraction(event), duration = origin.window.end - origin.window.start;
        if (Math.abs(a - b) * duration >= 1000) onNavigate(boundedWindow({
          start: origin.window.start + Math.min(a, b) * duration,
          end: origin.window.start + Math.max(a, b) * duration,
        }, Date.now()));
      }
    }
    drag.current = null; pinch.current = null; setSelection(null); showPreview(null);
  };
  return <ZIndexLayer zIndex={3000}><g>
    {selection && <rect x={plot.x + Math.min(...selection) * plot.width} y={plot.y}
      width={Math.abs(selection[1] - selection[0]) * plot.width} height={plot.height}
      fill="var(--chart-color)" fillOpacity={.17} stroke="var(--chart-color)" pointerEvents="none" />}
    <rect ref={rect} className="chart-gesture-surface" data-testid="chart-gesture-surface"
      x={plot.x} y={plot.y} width={plot.width} height={plot.height} fill="transparent"
      onDoubleClick={onReset} onPointerDown={start} onPointerMove={move} onPointerUp={event => stop(event)} onPointerCancel={event => stop(event, true)}>
      <title>Drag to zoom, Shift-drag to pan, Ctrl or Command-wheel to zoom, double-click to reset. Tap to pin a reading.</title>
    </rect>
  </g></ZIndexLayer>;
}
