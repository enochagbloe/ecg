# Web electricity analytics

Implemented in the existing Next.js dashboard and custom Node HTTP server. Optical diagnostics, stored lifetime counters, ingestion, sequence deduplication, customer authentication and firmware are unchanged.

## API and controls

`GET /api/v1/devices/:hardwareId/analytics?start=<UTC ISO>&end=<UTC ISO>&resolution=seconds|minutes|hours|days&timezone=Africa/Accra`

Uses the same signed dashboard-viewer session/Basic authentication as the existing dashboard device-state endpoint. It is not a customer mobile API; no customer/device ownership boundary was broadened. Responses are private, uncached snapshots. Start is inclusive and end exclusive. All database timestamps remain UTC. The selected IANA timezone controls display, custom input interpretation, today's energy and calendar-day bucket boundaries. Nonexistent DST local input is rejected; an ambiguous repeated local time resolves deterministically to one matching UTC instant. Use explicit UTC via the API to disambiguate repeated times.

Ranges are limited to 366 days and 1,800 buckets. The UI automatically coarsens an unreasonable resolution and explains the adjustment; direct API requests receive HTTP 400. Seconds, minutes and hours align to UTC boundaries; days align to local midnight and use the actual duration on 23/25-hour DST days. Edge buckets are clipped to the selected range.

The dashboard opens on a full-width Overview with current load, today's energy, range energy and peak demand. A separate Diagnostics tab contains optical diagnostics and lifetime device counters; panels remain mounted to preserve subscriptions and state. The default view covers 24 hours at minute resolution. Live monitoring and custom filtering remain available.

Recharts renders power as a filled stepped area and bucket energy as columns, with adaptive time labels, a detailed hover card, peak marker, keyboard navigation and a draggable time navigator. Gaps are preserved, and interpolation does not smooth away real load changes. Range average, peak bucket average, coverage and last measurement sit below the graph. Advanced resolution, timezone and calculation controls live under View settings. Second-resolution responses also include up to 200 exact pulse details in the expandable Pulse explorer, with a truncation indicator. Narrow the time range to inspect earlier pulses.

## Calculations and missing data

Calibration always comes from `Device.meterConstant`; no global fallback is introduced.

- Recorded energy: unique measured pulse count / meter constant (kWh).
- Interval-estimated power: `3600 / (meterConstant * intervalSeconds)` (kW). This is the mean over the interval between pulses, not an instantaneous measurement.
- Bucket-average power: each valid pulse-to-pulse interval contributes `(overlapSeconds / intervalSeconds) / meterConstant` kWh to each intersected bucket; divide the sum by the actual bucket duration in hours.
- Entire-range average: sum of those apportioned interval energies divided by range hours, available only when the entire range has valid interval coverage. This deliberately differs from pulse-count energy / duration at clipped interval boundaries, where counting the whole pulse would create misleading spikes.
- Peak interval power and peak bucket-average power are reported separately. The chart can show either. The first measured pulse timestamp and shortest overlapping interval are available in bucket inspection; the pulse table provides original timestamps and sequence identities.

An interval is usable only with consecutive sequence IDs, increasing timestamps, plausible clocks, no competing events within its boundaries, and duration at most 15 minutes. Longer intervals remain uncertain: historical data cannot distinguish a long low-load interval from loss of observation. Buckets without complete interval coverage have null average power; no extrapolation occurs after the last pulse. Empty energy buckets are drawn as gaps, not zero measurements. Recorded energy is the sum of observed pulses, not a claim that monitoring captured all consumption. Current power becomes unavailable when the meter is offline or the last measurement is over 90 seconds old.

Timestamps before 2020 or more than five minutes ahead of receipt are excluded from timed analytics. The API counts these clock-invalid pulses by upload time within the selected range, and the UI flags them. Lifetime counters remain untouched. Old/replayed measurements are placed by `occurredAt`, never `receivedAt`. Receipt timestamps are exposed separately for diagnostics.

**Existing data limits:** events do not persist RTC/NTP synchronization, monotonic pulse timing, heartbeat history, calibration history or an explicit monitoring-coverage flag. Plausible but wrong clocks cannot be detected reliably; no historical timestamp is silently corrected. Offline status comes from current heartbeat freshness, not reconstructed historical connectivity. Historical intervals are observational estimates, not proof of continuous sensor operation. A calibration change would reinterpret existing history; use a separate device record for a changed meter until calibration history exists. The original firmware's timestamp precision bounds the estimates; zero-length intervals are not converted to power. No firmware changes are part of this feature.

## Live updates and query efficiency

Existing authenticated Socket.IO `pulseData` and `deviceReset` events invalidate the analytics snapshot, coalesced to at most once a second; polling every 15 seconds also reconciles heartbeat status and missed messages. In-flight refreshes are not interrupted by pulse bursts. Settings and zoom persist. Snapshot replacement, rather than incrementing counters in the client, avoids replay/reconnect double counting. Settings changes abort stale fetches.

PostgreSQL performs grouping and interval apportionment; no unbounded raw event list is sent to the browser. The existing unique device/sequence index excludes duplicates and supports predecessor lookup; the device/measurement-time index bounds range scans. Interval segments are generated only for the buckets they overlap, rather than rescanning every event for every bucket. Queries run in a repeatable-read transaction with a 10-second statement timeout and 15-second transaction timeout. Large histories still require scanning the selected range; precomputed rollups are not introduced, and unusually large histories may time out and show an error rather than return partial/fabricated results.

## Additive migration and release

`prisma/migrations/20261103000000_analytics_received_index/migration.sql` adds `(deviceId, receivedAt)` for bounded receipt-time quality queries. No columns or data are removed or rewritten. Run the usual `pnpm db:deploy` against the target database before release. On large production tables, schedule index creation in an appropriate maintenance window; the ordinary index creation can temporarily block writes. This implementation applied migrations only to an isolated local validation database, not production.

## Verification

- `pnpm db:generate`: passed.
- `pnpm db:deploy`: all four migrations applied to isolated PostgreSQL 18.
- `pnpm typecheck`: passed. Existing typed fixtures were updated for the current Device schema and Next.js environment types.
- `pnpm lint`: passed with five existing warnings in `injest/test.ts`, `scripts/set-customer-password.ts`, and `server/routes/customerAuth.ts`.
- `TEST_DATABASE_URL=<isolated local database> pnpm test`: 58 passed, zero failed or skipped. Includes existing authentication, ingestion/deduplication, reset/socket, provisioning and customer tests; new tests execute production SQL in PGlite and the full analytics HTTP route in native PostgreSQL.
- `pnpm build`: production Next.js build passed. Existing Google-font downloads require network access. Existing baseline-browser-mapping age warnings remain.
- Browser visual verification: unavailable. Browser tools report local browser use disabled; the desktop fallback was stopped because computer-use could not verify the browser URL with enough confidence to enforce policy. No further browser interaction was attempted. Responsive/dark styling and keyboard/pointer handlers were reviewed in source; a browser interaction/accessibility audit remains a release follow-up.

PGlite is a development-only dependency used to execute actual PostgreSQL queries without external database credentials; see its [API documentation](https://pglite.dev/docs/api). Test data is isolated from production and is never used as a substitute for actual dashboard measurements.

## Frontend graph exploration upgrade (December 2026)

This upgrade changes only the existing chart UI, its navigation hook and scoped styles. Backend calculations, API contracts, authentication, ingestion, diagnostics, firmware and database records are unchanged. No dependency or migration is added. The verification above describes the original analytics release; current upgrade checks are recorded below.

- Expand Graph keeps the same mounted chart and settings, requests native fullscreen where permitted, and falls back to a fixed expanded panel. Exit Fullscreen and Escape restore focus. The expanded panel isolates background controls and traps keyboard focus.
- Graph navigation uses gestures: drag to zoom, Shift-drag to pan, Ctrl/Command-wheel to zoom, and double-click to reset. The zoom/pan/reset button bank was removed at the user's request. Plain wheel scrolling remains available. Pointer-based pinch is supported where the browser delivers both touch pointers; previous/next and range selectors remain available. Resolution automatically progresses to seconds for sufficiently narrow windows, preserving the existing 1,800-bucket and 366-day limits. Manual resolution choices are coarsened only when required by those limits.
- Previous/Next, Latest, Jump to date/time and Return to live preserve metric and timezone. Date/time input uses the existing timezone conversion policy. Reset Zoom returns to the selected preset/custom period. Historical navigation freezes the requested window; pulse notifications invalidate its small short-lived cache without moving it or repeatedly querying it. A reset/manual refresh reconciles the same historical window. Latest/Live resume rolling snapshots.
- Settings/navigation requests are debounced and stale requests aborted. Metric switches, pinning and expansion do not fetch analytics. CSV export is disabled while a different window or setting is pending. Export includes one row per original API bucket, exact UTC boundaries, local labels/timezone, metric, resolution, device, availability and available measurement fields. Nulls remain blank; recorded zero pulse counts and energy supplied by the API remain zero. Rendering-only endpoints are never exported as additional measurements.
- Power remains a stepped area with explicit gaps; energy remains bucket columns. Hover inspection and a persistent dismissible pinned reading show exact UTC bounds, local time, availability, bucket-average power, interval peak, energy, pulse count, coverage and interval duration. No missing readings are interpolated or replaced with zero power.

### Upgrade verification

- `pnpm db:generate`: passed; generated the existing client locally, without applying migrations.
- `pnpm test`: 92 tests, 89 passed, 0 failed, 3 skipped because `TEST_DATABASE_URL` was not configured. Includes eight new navigation/export tests covering resolution limits, anchored zoom, bounded pan, bucket lookup, nulls, timestamps, timezone labels and CSV escaping.
- `pnpm typecheck` and targeted ESLint on the changed TypeScript files: passed. Typecheck must run after the build rather than concurrently, because Next rebuilds its generated type directory.
- Full `pnpm lint`: blocked by 22 existing errors and 5 warnings in untouched files (`DeviceSettings.tsx`, `OpticalDiagnostics.tsx`, login and existing backend test fixtures, among others). These unrelated files were not changed.
- Production `pnpm build`: passed. Existing baseline-browser-mapping warnings remain.
- Browser verification uses an ignored, read-only local fixture server, with no production database or credential access. It exercises the real production frontend against explicitly labelled local UI test fixtures. It does not validate production measurements or replace backend tests.
- Browser checks verified selection over the filled plot, panning, automatic seconds drilldown, historical date jump, previous/next, unchanged history through test pulse notifications, persistent gap inspection, metric switching, expanded fallback/Escape, and a 390px viewport without horizontal page overflow. Browser access became unavailable during the final check after removing the button bank; the new double-click reset still requires browser confirmation. The reset action itself was verified before its button was removed.
- Physical touchscreen pinch and platform-specific wheel/native-fullscreen behavior still need device coverage. The expanded fallback remains available when native fullscreen is restricted. Browser CSV generation was observed; the browser download observer timed out, so saving the download still needs manual confirmation.

Deployment is withheld while full repository lint remains failing. No production migration, firmware deployment or credential change is part of this upgrade.

### Independent CSV date range

Export CSV opens a modal dialog with separate From/To dates and hour, minute and explicit AM/PM selectors. Each selection is spelled out with its full month name and 12-hour time. The timezone is shown (Africa/Accra is labelled Ghana time/GMT). Download CSV for Excel queries the existing analytics endpoint independently, preserving the visible graph and its live/historical settings. The end is exclusive; reversed, future and over-366-day ranges are rejected. Resolution automatically uses the finest supported interval that fits the existing 1,800-bucket limit. One download action replaces the earlier popup and competing download shortcuts. Escape, Cancel and Close dismiss the dialog and cancel a pending request; native modal focus isolation also works inside the expanded chart. The download retains the existing CSV fields, original bucket timestamps and missing-value behavior. No API, database or calculation changes are required.

### Stable live refresh

Pulse/poll refreshes now keep the settled chart, tooltip interaction, status text and summary readings visible while the next snapshot loads. Visible loading is reserved for initial load and changes to the requested period/settings. A temporary refresh failure retains the last successful snapshot with an explicit warning below the graph; it does not replace readings with empty values. Successful retries clear the warning. A coalescing refresh queue preserves a trailing refresh for pulses arriving during slow requests, without aborting an active request or double-counting pulses. Historical windows remain fixed. The overview is memoized against unrelated parent pulse renders, and summary cards reserve space for changing values and notes. Three regression tests cover burst/slow-request behavior, historical/reset behavior and cleanup. No ingestion or analytics formulas changed.
