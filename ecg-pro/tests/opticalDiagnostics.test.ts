import assert from "node:assert/strict";
import { test } from "node:test";
import {
  appendOpticalDiagnostic,
  opticalDiagnosticSchema,
  recentOpticalDiagnostics,
  type OpticalDiagnosticInput,
} from "../server/services/opticalDiagnosticService";

function make(deviceId: string): OpticalDiagnosticInput {
  return {
    deviceId, diagnosticOnly: true, minimum: 0, maximum: 432,
    baseline: 0, peakDelta: 432, onDelta: 30, offDelta: 10,
    samples: 110000, candidates: 10, detected: 2,
    shortRejected: 8, longRejected: 0, saturatedSamples: 0,
    queueDrops: 0, armed: true,
  };
}

test("remote optical diagnostics validates bounded telemetry only", () => {
  assert.equal(opticalDiagnosticSchema.safeParse(make("ECG-test")).success, true);
  assert.equal(opticalDiagnosticSchema.safeParse({ ...make("ECG-test"), maximum: 5000 }).success, false);
  assert.equal(opticalDiagnosticSchema.safeParse({ ...make("ECG-test"), deviceSecret: "leak" }).success, false);
  assert.equal(opticalDiagnosticSchema.safeParse({ ...make("ECG-test"), samples: -1 }).success, false);
});

test("pulse duration statistics are accepted while older firmware payloads remain valid", () => {
  const older = make("ECG-test-widths");
  assert.equal(opticalDiagnosticSchema.safeParse(older).success, true);
  const measured = {
    ...older,
    widthSamples: 4,
    minWidthUs: 26,
    maxWidthUs: 190,
    averageWidthUs: 81,
    lastWidthUs: 43,
    maxShortWidthUs: 92,
  };
  assert.equal(opticalDiagnosticSchema.safeParse(measured).success, true);
  assert.equal(opticalDiagnosticSchema.safeParse({ ...measured, maxWidthUs: -1 }).success, false);
  assert.equal(opticalDiagnosticSchema.safeParse({ ...measured, lastWidthUs: "43" }).success, false);
});

test("diagnostic history is rate limited and bounded, independently per device", () => {
  const deviceId = "ECG-test-diagnostics-unique";
  const other = "ECG-test-diagnostics-other";
  const t0 = Date.parse("2026-10-26T00:00:00.000Z");
  assert.ok(appendOpticalDiagnostic(make(deviceId), t0));
  assert.equal(appendOpticalDiagnostic(make(deviceId), t0 + 200), null);
  assert.ok(appendOpticalDiagnostic(make(other), t0 + 200));
  for (let i = 1; i <= 80; i++) appendOpticalDiagnostic(make(deviceId), t0 + i * 2000);
  const history = recentOpticalDiagnostics(deviceId);
  assert.equal(history.length, 60);
  assert.equal(history[0].receivedAt, new Date(t0 + 21 * 2000).toISOString());
  assert.equal(recentOpticalDiagnostics(other).length, 1);
});

test("light traces retain sub-threshold readings and reject malformed or unbounded buckets",()=>{
 const p={...make("trace-test"),currentAdc:99,currentDelta:-1,aboveOnSamples:0,belowOffSamples:20,samplingGaps:1,gapRejected:1,maxGapMs:30,widthRejected:1,evidenceRejected:1,signalBins:[[0,90,119,100],[100,99,130,100]]};
 assert.equal(opticalDiagnosticSchema.safeParse(p).success,true);
 for(const signalBins of [[[0,120,100,100]],[[0,0,4096,0]],[[5000,0,1,0]],[[1,0,1,0]],[[100,0,1,0],[0,0,1,0]],Array.from({length:51},()=>[0,0,1,0])])assert.equal(opticalDiagnosticSchema.safeParse({...p,signalBins}).success,false);
});
test("diagnostic explanation distinguishes thresholds from evidence and timing",async()=>{
 const {diagnosticExplanation}=await import("../app/components/opticalDiagnosticView");
 const p={...make("explanation"),candidates:0,detected:0,shortRejected:0,peakDelta:19,aboveOnSamples:0};
 assert.match(diagnosticExplanation(p),/below/);
 assert.match(diagnosticExplanation({...p,aboveOnSamples:1}),/rearm/);
 assert.match(diagnosticExplanation({...p,evidenceRejected:1}),/insufficient/);
 assert.match(diagnosticExplanation({...p,gapRejected:1}),/interrupted/);
 assert.match(diagnosticExplanation({...p,detected:1}),/passed/);
});
