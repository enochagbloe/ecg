CREATE TABLE "MeasurementSession" (
  "id" TEXT PRIMARY KEY,
  "deviceId" TEXT NOT NULL REFERENCES "Device"("id") ON DELETE RESTRICT,
  "label" TEXT NOT NULL,
  "startedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT clock_timestamp(),
  "startSequence" BIGINT NOT NULL CHECK ("startSequence" >= 0),
  "lifetimePulsesAtStart" BIGINT NOT NULL CHECK ("lifetimePulsesAtStart" >= 0)
);
CREATE INDEX "MeasurementSession_deviceId_startedAt_idx" ON "MeasurementSession"("deviceId", "startedAt");
