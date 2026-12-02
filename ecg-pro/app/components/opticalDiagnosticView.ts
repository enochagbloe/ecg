import type { OpticalDiagnosticInput } from "../../server/services/opticalDiagnosticService";
export function diagnosticExplanation(r: OpticalDiagnosticInput): string {
  if(r.detected>0)return `${r.detected} flash(es) passed the threshold and timing checks in this report.`;
  if((r.gapRejected??0)>0)return "A flash candidate was cancelled because sampling was interrupted.";
  if((r.evidenceRejected??0)>0)return "Light crossed ON, but there was insufficient high-light evidence to accept a pulse.";
  if(r.longRejected>0)return "A light candidate was rejected as too long or sustained light.";
  if(r.shortRejected>0)return "Light crossed ON, but the candidate was too short or had insufficient light evidence.";
  if(r.candidates>0)return "Light crossed ON; a candidate may still be measuring or waiting for stable darkness.";
  const crossed=r.aboveOnSamples===undefined?r.peakDelta>=r.onDelta:r.aboveOnSamples>0;
  return crossed ? "Light reached the reported ON level, but no completed candidate was counted. The detector may be waiting for stable darkness to rearm." : "The light signal stayed below the active ON threshold in this report.";
}
