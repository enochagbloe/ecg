CREATE TABLE "DeviceDiagnostic" (
 "id" TEXT PRIMARY KEY,"deviceId" TEXT NOT NULL,"bootId" TEXT NOT NULL,"reportSeq" BIGINT NOT NULL,
 "observedAt" TIMESTAMPTZ(3) NOT NULL,"receivedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,"payloadJson" TEXT NOT NULL,
 "issuesJson" TEXT NOT NULL,"hasIssues" BOOLEAN NOT NULL,"backendSequence" TEXT,
 CONSTRAINT "DeviceDiagnostic_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "Device"("id") ON DELETE RESTRICT ON UPDATE CASCADE);
CREATE INDEX "DeviceDiagnostic_deviceId_receivedAt_idx" ON "DeviceDiagnostic"("deviceId","receivedAt");
CREATE INDEX "DeviceDiagnostic_deviceId_hasIssues_receivedAt_idx" ON "DeviceDiagnostic"("deviceId","hasIssues","receivedAt");
CREATE TABLE "DiagnosticRequest" (
 "deviceId" TEXT PRIMARY KEY,"id" TEXT NOT NULL UNIQUE,"requestedAt" TIMESTAMPTZ(3) NOT NULL,
 "expiresAt" TIMESTAMPTZ(3) NOT NULL,"fulfilledAt" TIMESTAMPTZ(3),"reportId" TEXT,
 CONSTRAINT "DiagnosticRequest_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "Device"("id") ON DELETE RESTRICT ON UPDATE CASCADE);
