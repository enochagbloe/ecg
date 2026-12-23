"use client";
import { useCallback,useEffect,useRef,useState } from "react";
import { io } from "socket.io-client";
import { dashboardFetch } from "./dashboardFetch";
import type { DeviceHealth,HealthIssue } from "../../server/services/deviceHealthSchema";
import OpticalDiagnostics from "./OpticalDiagnostics";

type Entry={id:string;deviceId:string;receivedAt:string;observedAt:string;backendSequence:string|null;payload:DeviceHealth;issues:HealthIssue[]};
type RequestState={id:string;status?:string;expiresAt:string;fulfilledAt:string|null};
type ResponseData={logs:Entry[];request:RequestState|null;nextBefore:string|null};
const age=(ms:number|null)=>ms===null?"Not observed":ms<1000?`${ms} ms`:`${Math.floor(ms/1000)} s`;
const resetReasons:Record<number,string>={0:"Unknown",1:"Power-on",2:"External reset",3:"Software restart",4:"Panic",5:"Interrupt watchdog",6:"Task watchdog",7:"Watchdog",8:"Deep sleep",9:"Brownout",10:"SDIO",11:"USB",12:"JTAG",13:"eFuse",14:"Power glitch",15:"CPU lockup"};
function merge(a:Entry[],b:Entry[]) {
  return [...new Map([...a,...b].map(e=>[e.id,e])).values()].sort((x,y)=>y.receivedAt.localeCompare(x.receivedAt)).slice(0,100);
}
function Card({title,rows}:{title:string;rows:Array<[string,string|number]>}) {
  return <section className="health-card"><h3>{title}</h3><dl>{rows.map(([key,value])=><div key={key}><dt>{key}</dt><dd>{value}</dd></div>)}</dl></section>;
}
export default function DeviceHealthPanel({deviceId}:{deviceId:string}) {
  const [entries,setEntries]=useState<Entry[]>([]),[error,setError]=useState(""),[clock,setClock]=useState(Date.now());
  const [request,setRequest]=useState<RequestState|null>(null),[busy,setBusy]=useState(false),[loading,setLoading]=useState(true);
  const [errorsOnly,setErrorsOnly]=useState(false),[cursor,setCursor]=useState<string|null>(null);
  const [history,setHistory]=useState<Entry[]>([]),[nextCursor,setNextCursor]=useState<string|null>(null),[historyBusy,setHistoryBusy]=useState(false);
  const deviceRef=useRef(deviceId);deviceRef.current=deviceId;
  const url=`/api/v1/devices/${encodeURIComponent(deviceId)}/health-diagnostics`;
  useEffect(()=>{
    let active=true,inFlight=false;const controller=new AbortController();
    setEntries([]);setRequest(null);setCursor(null);setError("");setLoading(true);setBusy(false);
    const apply=(entry:Entry)=>{if(active && entry.deviceId===deviceId)setEntries(current=>merge(current,[entry]));};
    const load=async()=>{
      if(inFlight)return;inFlight=true;
      try {
        const response=await dashboardFetch(url,{cache:"no-store",signal:controller.signal});
        if(!response.ok)throw new Error(`Diagnostics unavailable (HTTP ${response.status})`);
        const data:ResponseData=await response.json();
        if(active){setEntries(current=>merge(current,data.logs));setRequest(data.request);setError("");}
      }catch(e){if(active && !controller.signal.aborted)setError(e instanceof Error?e.message:"Cannot load diagnostics");}
      finally{inFlight=false;if(active)setLoading(false);}
    };
    const socket=io({transports:["websocket"],withCredentials:true});socket.on("deviceHealth",apply);socket.on("connect",()=>void load());
    void load();const timer=setInterval(()=>{setClock(Date.now());void load();},5000);
    return()=>{active=false;controller.abort();clearInterval(timer);socket.disconnect();};
  },[deviceId,url]);
  const ask=useCallback(async()=>{
    setBusy(true);setError("");
    try{
      const response=await dashboardFetch(url,{method:"POST",headers:{"Content-Type":"application/json","X-GridLoRa-Action":"diagnostic-report"},body:"{}"});
      if(!response.ok)throw new Error(`Report request failed (HTTP ${response.status})`);
      const data=await response.json();if(deviceRef.current===deviceId)setRequest({...data.request,status:"pending"});
    }catch(e){if(deviceRef.current===deviceId)setError(e instanceof Error?e.message:"Report request failed");}finally{if(deviceRef.current===deviceId)setBusy(false);}
  },[url,deviceId]);
  useEffect(()=>{
    let active=true;const controller=new AbortController();
    const params=new URLSearchParams();if(cursor)params.set("before",cursor);if(errorsOnly)params.set("errors","1");
    let inFlight=false;
    const load=async()=>{
      if(inFlight)return;inFlight=true;setHistoryBusy(true);
      try {const response=await dashboardFetch(`${url}?${params}`,{cache:"no-store",signal:controller.signal});
        if(!response.ok)throw new Error(`History unavailable (HTTP ${response.status})`);
        const data:ResponseData=await response.json();
        if(active){setHistory(data.logs);setNextCursor(data.nextBefore);}
      }catch(e){if(active && !controller.signal.aborted)setError(e instanceof Error?e.message:"History unavailable");}
      finally{inFlight=false;if(active)setHistoryBusy(false);}
    };
    void load();const timer=cursor?null:setInterval(()=>void load(),5000);
    return()=>{active=false;controller.abort();if(timer)clearInterval(timer);};
  },[url,cursor,errorsOnly]);
  const latest=entries.find(entry=>entry.deviceId===deviceId),v=latest?.payload;
  const stale=!latest || clock-Date.parse(latest.observedAt)>75000;
  const requestStatus=request?.fulfilledAt?"Completed":request && Date.parse(request.expiresAt)<=clock?"Expired — device did not return a report":"Pending — waiting for the next heartbeat";
  return <section className="health-diagnostics" aria-label={`Diagnostics for ${deviceId}`}>
    <header><div><h2>Device diagnostics · {deviceId}</h2><p>Live heartbeat snapshots and 30-day diagnostic history.</p></div>
      <button type="button" disabled={busy || !!request && !request.fulfilledAt && Date.parse(request.expiresAt)>clock} onClick={()=>void ask()}>{busy?"Requesting…":"Request diagnostic report"}</button></header>
    {error && <p className="health-error" role="alert">{error}</p>}
    {request && <p role="status">Diagnostic request: {requestStatus}. This does not reset the device or change its readings.</p>}
    {loading && <p role="status">Loading diagnostics…</p>}
    {!loading && !v && <><p>No detailed heartbeat received yet. The diagnostics firmware must be installed before these fields become available.</p><OpticalDiagnostics deviceId={deviceId}/></>}
    {v && <>
      <p className={stale?"health-warning":"health-fresh"}>{stale?"No fresh heartbeat — current power, capture and connectivity are unknown.":"Device heartbeat received — this confirms contact, not counting accuracy."} Last received {new Date(latest.receivedAt).toLocaleString()}.</p>
      <div className="health-categories">{(["capture","buffer","communication","backend"] as const).map(category=>{
        const issues=latest.issues.filter(i=>i.category===category);
        return <section key={category} className={`health-card ${stale?"":issues.length?"health-warning":""}`}><h3>{category[0].toUpperCase()+category.slice(1)}</h3>
          <p>{stale?"Current status unknown":issues.length?issues.map(i=>i.message).join(" "):"No reported fault"}</p></section>;
      })}</div>
      <div className="health-grid">
        <Card title="Sensor and capture" rows={[["Capture process",v.capture.state],["Sample age at report",age(v.capture.sampleAgeMs)],
          ["ADC / recent range",`${v.capture.adc} / ${v.capture.minimum}–${v.capture.maximum}`],["Baseline",v.capture.baseline],
          ["ON / OFF threshold",v.capture.sampleAgeMs===null?"Not observed":`${v.capture.baseline+v.capture.onDelta} / ${v.capture.baseline+v.capture.offDelta} ADC`],
          ["Threshold delta",`+${v.capture.onDelta} / +${v.capture.offDelta}`],["Detector armed",v.capture.armed?"Yes":"No"],
          ["Raw threshold crossings",v.capture.rawEdges],["Candidates",v.capture.candidates],["Accepted / rejected",`${v.capture.accepted} / ${v.capture.rejected}`],
          ["Dropped at queue",v.buffer.dropped],["Last accepted flash age",age(v.capture.lastPulseAgeMs)],["Sampling gaps (window)",v.capture.samplingGaps],
          ["Signal observation",v.capture.sampleAgeMs===null?"No sample window available yet":v.capture.maximum===4095?"ADC reached saturation":v.capture.minimum===v.capture.maximum?"Flat signal; dark, no flashes or sensor fault cannot be distinguished":"Signal is changing"]]}/>
        <Card title="Memory and buffers" rows={[["Free / minimum heap",`${v.memory.free} / ${v.memory.minimum} B`],["Largest free block",`${v.memory.largest} B`],
          ["RAM queue",`${v.buffer.used} / ${v.buffer.capacity}`],["Saved pending",`${v.buffer.pending} / ${v.buffer.limit}`],
          ["Flash used / total",`${v.buffer.flashUsed} / ${v.buffer.flashTotal} B`],["Storage blocked",v.buffer.blocked?"Yes":"No"],
          ["Storage halted",v.buffer.halted?"Yes":"No"],["Historical loss flag",v.buffer.lossHistory?"Recorded — not necessarily a current failure":"None recorded"]]}/>
        <Card title="Uploads and acknowledgements" rows={[["Attempts / successful batches",`${v.upload.attempts} / ${v.upload.successes}`],["Failed attempts / retries",`${v.upload.failures} / ${v.upload.retries}`],
          ["Retry backoff",`${v.upload.backoffMs} ms`],["Last HTTP / result",`${v.upload.http} / ${v.upload.result}`],["Last upload latency",`${v.upload.latencyMs} ms`],
          ["Last successful upload age",age(v.upload.lastSuccessAgeMs)],["Local head / durable ACK",`${v.sequence.head} / ${v.sequence.ack}`],
          ["Backend last sequence",latest.backendSequence??"None"],["Heartbeat failures",v.heartbeat.failures]]}/>
        <Card title="Connection and device" rows={[["Wi-Fi at report",v.wifi.connected?"Connected":"Disconnected"],["Signal strength",`${v.wifi.rssi} dBm`],
          ["Disconnects / reconnects",`${v.wifi.disconnects} / ${v.wifi.reconnects}`],["Heartbeat latency",`${v.heartbeat.latencyMs} ms`],
          ["Uptime",age(v.device.uptimeMs)],["Firmware build",v.device.firmwareBuild],["Restart reason",resetReasons[v.device.resetReason]??`Code ${v.device.resetReason}`],
          ["OTA status",v.device.otaState],["Boot ID",v.bootId]]}/>
      </div>
      <p className="health-note">Counters are since this boot unless labelled “window.” Raw threshold crossings are not verified meter pulses. Zero accepted pulses alone does not prove a capture failure. Snapshot ages describe the report time. During a backlog, reports may arrive every 60 seconds.</p>
    </>}
    <section className="health-card"><header><h3>Historical reports and errors</h3><label><input type="checkbox" checked={errorsOnly} onChange={e=>{setErrorsOnly(e.target.checked);setCursor(null);}}/> Errors and warnings only</label></header>
      <div className="health-table"><table><thead><tr><th>Received</th><th>Category</th><th>Findings</th><th>Head / ACK</th></tr></thead><tbody>
        {history.filter(e=>e.deviceId===deviceId).map(e=><tr key={e.id}><td>{new Date(e.receivedAt).toLocaleString()}</td><td>{[...new Set(e.issues.map(i=>i.category))].join(", ")||"Heartbeat"}</td><td>{e.issues.map(i=>i.message).join(" ")||"No reported fault"}</td><td>{e.payload.sequence.head} / {e.payload.sequence.ack}</td></tr>)}
      </tbody></table></div>
      {!historyBusy && !history.some(e=>e.deviceId===deviceId) && <p>No matching saved reports for this device.</p>}
      {cursor && <button disabled={historyBusy} onClick={()=>setCursor(null)}>Latest reports</button>}
      {nextCursor && <button disabled={historyBusy} onClick={()=>setCursor(nextCursor)}>{historyBusy?"Loading…":"Older reports"}</button>}
    </section>
  </section>;
}
