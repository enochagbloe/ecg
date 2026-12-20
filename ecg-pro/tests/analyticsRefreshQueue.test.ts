import assert from "node:assert/strict";
import { test } from "node:test";
import { createAnalyticsRefreshQueue } from "../app/components/analyticsRefreshQueue";

test("pulse bursts coalesce and a pulse during a slow request produces a trailing refresh", t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let fetching = false, count = 0;
  const queue = createAnalyticsRefreshQueue(() => count++, () => fetching, () => false);
  for (let i = 0; i < 100; i++) queue.refresh();
  t.mock.timers.tick(1000);
  assert.equal(count, 1);
  fetching = true;
  queue.refresh();
  t.mock.timers.tick(5000);
  assert.equal(count, 1, "never interrupt an active snapshot");
  fetching = false;
  t.mock.timers.tick(1000);
  assert.equal(count, 2, "the final pulse must not be lost");
  queue.dispose();
});

test("historical exploration stays fixed while a reset still reconciles it", t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let historical = false, count = 0;
  const queue = createAnalyticsRefreshQueue(() => count++, () => false, () => historical);
  queue.refresh();
  historical = true;
  t.mock.timers.tick(1000);
  assert.equal(count, 0);
  queue.refresh();
  t.mock.timers.tick(1000);
  assert.equal(count, 0);
  queue.refresh(true);
  t.mock.timers.tick(1000);
  assert.equal(count, 1);
  queue.dispose();
});

test("unmount cancels pending work and ignores subsequent notifications", t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let count = 0;
  const queue = createAnalyticsRefreshQueue(() => count++, () => false, () => false);
  queue.refresh(); queue.dispose(); queue.refresh();
  t.mock.timers.tick(10000);
  assert.equal(count, 0);
});
