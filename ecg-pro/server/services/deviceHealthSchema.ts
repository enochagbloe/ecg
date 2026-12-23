import { z } from "zod";
const count = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const age = count.nullable();
const adc = z.number().int().min(0).max(4095);
const sequence = z.string().regex(/^(0|[1-9][0-9]{0,15})$/).refine(v=>BigInt(v)<=BigInt(Number.MAX_SAFE_INTEGER));
export const deviceHealthSchema = z.object({
  version:z.literal(3), bootId:z.string().regex(/^[a-f0-9]{32}$/), reportSeq:count.positive(),
  requestedId:z.string().uuid().nullable(),
  capture:z.object({
    state:z.enum(["starting","running","task-error"]), sampleAgeMs:age, lastPulseAgeMs:age,
    adc,minimum:adc,maximum:adc,baseline:adc,onDelta:adc,offDelta:adc,armed:z.boolean(),
    rawEdges:count,candidates:count,accepted:count,rejected:count,
    windowAccepted:count,windowRejected:count,windowDropped:count,samplingGaps:count,
  }).strict(),
  memory:z.object({free:count,minimum:count,largest:count}).strict(),
  buffer:z.object({used:count,capacity:count.positive(),pending:count,limit:count.positive(),
    dropped:count,blocked:z.boolean(),halted:z.boolean(),lossHistory:z.boolean(),flashUsed:count,flashTotal:count}).strict(),
  upload:z.object({attempts:count,successes:count,failures:count,retries:count,backoffMs:count,
    http:z.number().int().min(-10000).max(599),result:z.number().int().min(0).max(4),latencyMs:count,lastSuccessAgeMs:age}).strict(),
  wifi:z.object({connected:z.boolean(),rssi:z.number().int().min(-127).max(0),disconnects:count,reconnects:count}).strict(),
  device:z.object({uptimeMs:count,firmwareBuild:count,resetReason:z.number().int().min(0).max(255),otaState:z.string().regex(/^[a-z-]{1,32}$/)}).strict(),
  sequence:z.object({head:sequence,ack:sequence}).strict(),
  heartbeat:z.object({failures:count,http:z.number().int().min(-10000).max(599),latencyMs:count}).strict(),
}).strict().refine(v=>BigInt(v.sequence.ack)<=BigInt(v.sequence.head),"ACK exceeds captured head")
  .refine(v=>v.buffer.used<=v.buffer.capacity && v.buffer.pending<=v.buffer.limit,"Invalid buffer occupancy");
export type DeviceHealth = z.infer<typeof deviceHealthSchema>;
export type HealthIssue = { category:"capture"|"buffer"|"communication"|"backend"; severity:"warning"|"error"; message:string };
export function healthIssues(v:DeviceHealth):HealthIssue[] {
  const issues:HealthIssue[]=[];
  if(v.capture.state==="task-error" || (v.capture.state==="running" && (v.capture.sampleAgeMs===null || v.capture.sampleAgeMs>15000)))
    issues.push({category:"capture",severity:"error",message:"Capture task is unavailable or its sensor samples have stopped."});
  else if(v.capture.sampleAgeMs!==null && v.capture.sampleAgeMs<=15000 && v.capture.windowRejected>0 && !v.capture.windowAccepted)
    issues.push({category:"capture",severity:"warning",message:"Light transitions are being rejected by the detector. Check threshold, timing and mounting."});
  if(v.buffer.halted || v.buffer.blocked || v.buffer.used>=v.buffer.capacity || v.buffer.pending>=v.buffer.limit)
    issues.push({category:"buffer",severity:"error",message:"Storage is blocked, halted or full. Saved records must be retained."});
  if(v.capture.sampleAgeMs!==null && v.capture.sampleAgeMs<=15000 && v.capture.windowDropped>0)
    issues.push({category:"buffer",severity:"error",message:"New captures were rejected by the RAM queue in the reported window."});
  if(v.buffer.used>v.buffer.capacity*0.8 || v.buffer.pending>v.buffer.limit*0.8)
    issues.push({category:"buffer",severity:"warning",message:"Pulse backlog is near capacity."});
  if(!v.wifi.connected || (v.upload.attempts>0 && v.upload.http<=0 && v.upload.result!==0))
    issues.push({category:"communication",severity:"error",message:"Wi-Fi, TLS or transport failure. No HTTP response was received."});
  else if(v.wifi.rssi < -75)
    issues.push({category:"communication",severity:"warning",message:"Weak Wi-Fi signal."});
  if(v.upload.attempts>0 && (v.upload.http>=400 || v.upload.result===1 || v.upload.result===2 || v.upload.result===4))
    issues.push({category:"backend",severity:"error",message:`Pulse upload rejected or conflicted (HTTP ${v.upload.http}, result ${v.upload.result}).`});
  else if(v.upload.attempts>0 && v.upload.http>=200 && v.upload.result!==0)
    issues.push({category:"backend",severity:"error",message:"HTTP responded, but the acknowledgement or local ACK checkpoint failed."});
  return issues;
}
