/** Coalesce pulse bursts without dropping the final pulse during a slow fetch. */
export function createAnalyticsRefreshQueue(invalidate: () => void, busy: () => boolean, historical: () => boolean) {
  let queued: ReturnType<typeof setTimeout> | undefined;
  let forced = false;
  let disposed = false;
  const flush = () => {
    if (disposed) return;
    if (busy()) { queued = setTimeout(flush, 1000); return; }
    queued = undefined;
    if (!historical() || forced) invalidate();
    forced = false;
  };
  return {
    refresh(force = false) {
      if (disposed || historical() && !force) return;
      forced ||= force;
      if (!queued) queued = setTimeout(flush, 1000);
    },
    dispose() { disposed = true; clearTimeout(queued); },
  };
}
