"use client";

import { useCallback, useEffect, useRef, useState, type RefObject } from "react";

export function useExpandedChart(panel: RefObject<HTMLElement | null>) {
  const [expanded, setExpanded] = useState(false);
  const native = useRef(false);
  const returnFocus = useRef<HTMLElement | null>(null);
  const close = useCallback(() => {
    if (document.fullscreenElement === panel.current) void document.exitFullscreen().catch(() => {});
    native.current = false;
    setExpanded(false);
  }, [panel]);
  const toggle = async () => {
    if (expanded) { close(); return; }
    returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setExpanded(true);
    try {
      if (panel.current?.requestFullscreen && document.fullscreenEnabled) {
        await panel.current.requestFullscreen();
        native.current = true;
      }
    } catch { /* The fixed expanded panel is the accessible fallback. */ }
  };
  useEffect(() => {
    const changed = () => {
      if (native.current && document.fullscreenElement !== panel.current) close();
    };
    document.addEventListener("fullscreenchange", changed);
    return () => document.removeEventListener("fullscreenchange", changed);
  }, [close, panel]);
  useEffect(() => {
    if (!expanded || !panel.current) return;
    const element = panel.current;
    const priorOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    // Isolate the overlay without moving or remounting any stateful components.
    const siblings: { element: HTMLElement; inert: boolean }[] = [];
    let branch: HTMLElement = element;
    while (branch.parentElement) {
      for (const sibling of branch.parentElement.children) {
        if (sibling !== branch && sibling instanceof HTMLElement) {
          siblings.push({ element: sibling, inert: sibling.inert }); sibling.setAttribute("inert", "");
        }
      }
      branch = branch.parentElement;
      if (branch === document.body) break;
    }
    const focusable = () => Array.from((element.querySelector("dialog[open]") ?? element).querySelectorAll<HTMLElement>(
      'button:not([disabled]), input:not([disabled]), select:not([disabled]), a[href], [tabindex="0"]',
    )).filter(node => node.getClientRects().length > 0);
    focusable()[0]?.focus();
    const keydown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && element.querySelector("dialog[open]")) return;
      if (event.key === "Escape") { event.preventDefault(); close(); }
      if (event.key === "Tab") {
        const targets = focusable();
        const first = targets[0], last = targets.at(-1);
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
      }
    };
    document.addEventListener("keydown", keydown);
    return () => {
      document.removeEventListener("keydown", keydown);
      document.body.style.overflow = priorOverflow;
      siblings.forEach(sibling => { if (sibling.inert) sibling.element.setAttribute("inert", ""); else sibling.element.removeAttribute("inert"); });
      returnFocus.current?.focus();
    };
  }, [expanded, close, panel]);
  return { expanded, toggle, close };
}
