import type { OpticalDiagnostic } from "../../server/services/opticalDiagnosticService";
export default function OpticalSignalTrace({report:r}:{report:OpticalDiagnostic}) {
 const bins=r.signalBins;
 if(!bins?.length)return <p className="mt-5 rounded border border-slate-200 bg-white p-3 text-sm text-slate-600">Detailed light trace is waiting for the updated S3 firmware. The summary readings above remain available from older firmware.</p>;
 const values=bins.flatMap(b=>[b[1],b[2],b[3],b[3]+r.onDelta,b[3]+r.offDelta]);
 const low=Math.max(0,Math.floor(Math.min(...values)/20)*20),high=Math.max(low+40,Math.ceil(Math.max(...values)/20)*20);
 const x=(ms:number)=>55+ms/5000*890,y=(adc:number)=>250-(adc-low)/(high-low)*215;
 return <figure className="mt-6 rounded-lg border border-slate-200 bg-white p-4"><h3 className="text-sm font-semibold">Light signal and active thresholds</h3><p className="mt-1 text-xs text-slate-600">Latest five-second device window. Each 100 ms bar preserves sampled minimum/maximum ADC, including below-threshold light. Threshold segments use the baseline at the end of each bucket.</p>
 <svg viewBox="0 0 1000 290" role="img" aria-label="Sampled light intensity, background baseline, ON and OFF thresholds during the latest report" className="mt-3 w-full">
 {[low,(low+high)/2,high].map(v=><g key={v}><line x1="55" x2="945" y1={y(v)} y2={y(v)} stroke="#e2e8f0"/><text x="48" y={y(v)+4} textAnchor="end" fontSize="13" fill="#475569">{Math.round(v)}</text></g>)}
 {bins.map(b=><g key={b[0]}><title>{`${b[0]}-${b[0]+100} ms: ADC ${b[1]}-${b[2]}, baseline ${b[3]}, ON ${b[3]+r.onDelta}, OFF ${b[3]+r.offDelta}`}</title><rect x={x(b[0])+1} y={y(b[2])} width="15" height={Math.max(1,y(b[1])-y(b[2]))} fill="#3b82f6" opacity="0.65"/>
 {[[b[3],"#475569"],[b[3]+r.onDelta,"#dc2626"],[b[3]+r.offDelta,"#059669"]].map(([value,color])=><line key={color} x1={x(b[0])} x2={x(b[0]+100)} y1={y(Number(value))} y2={y(Number(value))} stroke={String(color)} strokeWidth="2"/>)}</g>)}
 {[0,1,2,3,4,5].map(t=><text key={t} x={x(t*1000)} y="275" textAnchor="middle" fontSize="13" fill="#475569">{t}s</text>)}
 </svg><figcaption className="flex flex-wrap gap-4 text-xs"><span className="text-blue-700">Blue: sampled ADC range</span><span className="text-slate-600">Grey: background</span><span className="text-red-700">Red: ON threshold</span><span className="text-emerald-700">Green: OFF threshold</span></figcaption><p className="mt-2 text-xs text-slate-500">This is a bounded signal envelope, not every ADC sample. It does not simulate pulse counts at other thresholds. Values update with each five-second report.</p></figure>;
}
