import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import type { PrismaClient } from "@prisma/client";
import { PGlite } from "@electric-sql/pglite";
import { createDeviceHealthService } from "../server/services/deviceHealthService";
import { deviceHealthSchema,healthIssues,type DeviceHealth } from "../server/services/deviceHealthSchema";
import { hashSecret } from "../server/services/deviceAuthService";
import { createDeviceHealthHandler } from "../server/routes/deviceHealth";
import { pulseSchema } from "../server/services/pulseService";

const token="test-only-diagnostics-device-secret-000000000000";
const boot="0123456789abcdef0123456789abcdef";
function report():DeviceHealth { return {
  version:3,bootId:boot,reportSeq:1,requestedId:null,
  capture:{state:"running",sampleAgeMs:10,lastPulseAgeMs:null,adc:350,minimum:350,maximum:350,baseline:350,onDelta:20,offDelta:10,
    armed:true,rawEdges:0,candidates:0,accepted:0,rejected:0,windowAccepted:0,windowRejected:0,windowDropped:0,samplingGaps:0},
  memory:{free:100000,minimum:90000,largest:80000},
  buffer:{used:0,capacity:512,pending:0,limit:1024,dropped:0,blocked:false,halted:false,lossHistory:false,flashUsed:4096,flashTotal:1441792},
  upload:{attempts:0,successes:0,failures:0,retries:0,backoffMs:0,http:0,result:0,latencyMs:0,lastSuccessAgeMs:null},
  wifi:{connected:true,rssi:-50,disconnects:0,reconnects:0},
  device:{uptimeMs:10000,firmwareBuild:2026122101,resetReason:3,otaState:"idle"},
  sequence:{head:"0",ack:"0"},heartbeat:{failures:0,http:0,latencyMs:0},
}; }
function memory() {
  let reports=new Map<string,any>(),requests=new Map<string,any>(),time=new Date("2026-12-21T00:00:00Z");
  let fail=false,deleted=0,locked=0;
  const device={id:"device-id",hardwareId:"TEST",isActive:true,apiKeyHash:hashSecret(token)};
  const api:any={
    device:{findUnique:async({where}:any)=>where.hardwareId==="TEST"?device:null},
    $queryRaw:async()=>{++locked;return [{id:device.id}];},
    deviceDiagnostic:{
      findUnique:async({where}:any)=>reports.get(where.id)??null,
      upsert:async({where,create}:any)=>{if(fail)throw new Error("simulated database failure");if(!reports.has(where.id))reports.set(where.id,create);return reports.get(where.id);},
      findMany:async({where,take}:any)=>[...reports.values()].filter(r=>r.deviceId===where.deviceId && (!where.hasIssues || r.hasIssues) && (!where.OR || where.OR.some((condition:any)=>condition.id ? +r.receivedAt===+condition.receivedAt && r.id<condition.id.lt : r.receivedAt<condition.receivedAt.lt))).sort((a,b)=>b.receivedAt-a.receivedAt || b.id.localeCompare(a.id)).slice(0,take),
      deleteMany:async({where}:any)=>{assert.equal(where.deviceId,device.id);for(const [id,r] of reports)if(r.receivedAt<where.receivedAt.lt){reports.delete(id);++deleted;}return {count:deleted};},
    },
    diagnosticRequest:{
      findUnique:async({where}:any)=>requests.get(where.deviceId)??null,
      upsert:async({where,create,update}:any)=>{const value=requests.has(where.deviceId)?{...requests.get(where.deviceId),...update}:create;requests.set(where.deviceId,value);return value;},
      updateMany:async({where,data}:any)=>{const r=requests.get(where.deviceId);if(r && r.id===where.id && !r.fulfilledAt && r.expiresAt>where.expiresAt.gt){Object.assign(r,data);return {count:1};}return {count:0};},
    },
  };
  let tail=Promise.resolve();
  api.$transaction=async(work:any)=>{const previous=tail;let release!:()=>void;tail=new Promise<void>(r=>release=r);await previous;
    const beforeReports=structuredClone(reports),beforeRequests=structuredClone(requests);
    try{return await work(api);}catch(e){reports=beforeReports;requests=beforeRequests;throw e;}finally{release();}};
  return {client:api as PrismaClient,now:()=>time,advance:(ms:number)=>{time=new Date(+time+ms);},fail:(value:boolean)=>{fail=value;},
    size:()=>reports.size,deleted:()=>deleted,locked:()=>locked};
}

test("actual firmware heartbeat fixture conforms to strict backend schema",async()=>{
  const wire=JSON.parse(await readFile(new URL("../../../.pio/diagnostic-wire-fixture.json",import.meta.url),"utf8"));
  const parsed=pulseSchema.parse(wire);assert.equal(parsed.pulse,0);
  assert.equal(parsed.diagnostics?.version,3);assert.equal(parsed.diagnostics?.wifi.disconnects,1);
  assert.equal(parsed.diagnostics?.heartbeat.failures,1);assert.ok(parsed.diagnostics?.requestedId);
});
test("diagnostic schema excludes secrets, unsafe sequences and invalid queue data",()=>{
  assert.equal(deviceHealthSchema.safeParse(report()).success,true);
  for(const bad of [{...report(),password:"secret"},{...report(),sequence:{head:"9007199254740992",ack:"0"}},
    {...report(),sequence:{head:"1",ack:"2"}},{...report(),buffer:{...report().buffer,used:513}},
    {...report(),requestedId:"reset-the-device"}])assert.equal(deviceHealthSchema.safeParse(bad).success,false);
});
test("no pulses and flat readings are not falsely classified as capture failure",()=>{
  assert.deepEqual(healthIssues(report()),[]);
  const value=report();value.capture.sampleAgeMs=20000;
  assert.equal(healthIssues(value)[0].category,"capture");
});
test("capture, buffer, network and backend conditions are distinguished",()=>{
  const value=report();value.capture.windowRejected=3;value.buffer.blocked=true;value.wifi.connected=false;
  value.upload={...value.upload,attempts:1,failures:1,http:401,result:2};
  assert.deepEqual(new Set(healthIssues(value).map(i=>i.category)),new Set(["capture","buffer","communication","backend"]));
  value.capture.sampleAgeMs=20000;value.capture.windowDropped=2;value.buffer.blocked=false;
  assert.ok(!healthIssues(value).some(i=>i.message.includes("RAM queue")),"old optical windows cannot assert current drops");
});
test("durable report retry is idempotent, identity collision and unauthorized writes fail",async()=>{
  const db=memory(),service=createDeviceHealthService(db.client,db.now);
  const first=await service.ingest("TEST",token,report(),"0",60000);
  assert.equal(first.diagnosticAccepted,true);assert.equal(first.entry.observedAt,"2026-12-20T23:59:00.000Z");
  db.advance(5000);const duplicate=await service.ingest("TEST",token,report(),"0",65000);
  assert.equal(db.size(),1);assert.equal(duplicate.entry.receivedAt,first.entry.receivedAt);
  await assert.rejects(service.ingest("TEST",token,{...report(),device:{...report().device,uptimeMs:20000}},"0"),/identity conflict/);
  await assert.rejects(service.ingest("TEST","wrong",{...report(),reportSeq:2},"0"));
  assert.equal(db.size(),1);assert.ok(db.locked()>0);
});
test("database failure does not acknowledge or fulfill the requested report",async()=>{
  const db=memory(),service=createDeviceHealthService(db.client,db.now);
  const request=await service.request("TEST");db.fail(true);
  await assert.rejects(service.ingest("TEST",token,{...report(),requestedId:request.id},"0"),/database failure/);
  assert.equal(db.size(),0);assert.equal((await service.read("TEST")).request?.status,"pending");
  db.fail(false);await service.ingest("TEST",token,{...report(),requestedId:request.id},"0");
  assert.equal((await service.read("TEST")).request?.status,"completed");
});
test("remote requests coalesce, survive service reconstruction, expire and are device scoped",async()=>{
  const db=memory(),service=createDeviceHealthService(db.client,db.now);
  const [a,b]=await Promise.all([service.request("TEST"),service.request("TEST")]);assert.equal(a.id,b.id);
  const restarted=createDeviceHealthService(db.client,db.now);
  const reply=await restarted.ingest("TEST",token,report(),null);assert.equal(reply.diagnosticRequestId,a.id);
  db.advance(300001);assert.equal((await restarted.read("TEST")).request?.status,"expired");
  assert.equal((await restarted.ingest("TEST",token,{...report(),reportSeq:2},null)).diagnosticRequestId,null);
  await assert.rejects(restarted.read("OTHER"),/Device not found/);
});
test("history survives service restart and retention only deletes old telemetry",async()=>{
  const db=memory(),service=createDeviceHealthService(db.client,db.now);
  await service.ingest("TEST",token,report(),null);db.advance(31*86400000);
  const value=report();value.reportSeq=120;value.buffer.blocked=true;
  await service.ingest("TEST",token,value,null);assert.equal(db.deleted(),1);
  const result=await createDeviceHealthService(db.client,db.now).read("TEST",true);
  assert.equal(result.logs.length,1);assert.equal(result.logs[0].issues[0].category,"buffer");
});
test("dashboard HTTP endpoints require authentication and same-origin report requests",async()=>{
  process.env.DASHBOARD_USERNAME="health-test";process.env.DASHBOARD_PASSWORD="test-only-dashboard-password-000000000000000000";
  const db=memory(),handler=createDeviceHealthHandler(db.client);
  const server=createServer((req,res)=>{void handler(req,res,"TEST").catch((e:any)=>{res.writeHead(e.status??500);res.end();});});
  await new Promise<void>(r=>server.listen(0,"127.0.0.1",r));
  const url=`http://127.0.0.1:${(server.address() as AddressInfo).port}/health-diagnostics`;
  const headers={Authorization:`Basic ${Buffer.from(`${process.env.DASHBOARD_USERNAME}:${process.env.DASHBOARD_PASSWORD}`).toString("base64")}`,"Content-Type":"application/json"};
  try{
    assert.equal((await fetch(url)).status,401);
    assert.equal((await fetch(url,{headers})).status,200);
    assert.equal((await fetch(url,{method:"POST",headers,body:"{}"})).status,403);
    assert.equal((await fetch(url,{method:"POST",headers:{...headers,"X-GridLoRa-Action":"diagnostic-report","Sec-Fetch-Site":"cross-site"},body:"{}"})).status,403);
    assert.equal((await fetch(url,{method:"POST",headers:{...headers,"X-GridLoRa-Action":"diagnostic-report"},body:"{}"})).status,202);
  }finally{server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()));}
});
test("new migration creates only diagnostics tables; existing pulse data survives",async()=>{
  const db=new PGlite();
  try{
    await db.exec('CREATE TABLE "Device"("id" TEXT PRIMARY KEY);CREATE TABLE "PulseEvent"("id" TEXT PRIMARY KEY);INSERT INTO "Device" VALUES (\'d\');INSERT INTO "PulseEvent" VALUES (\'saved-pulse\');');
    const sql=await readFile(new URL("../prisma/migrations/20261221000000_device_health/migration.sql",import.meta.url),"utf8");
    await db.exec(sql);
    assert.deepEqual((await db.query('SELECT "id" FROM "PulseEvent"')).rows,[{id:"saved-pulse"}]);
    await db.exec('BEGIN;INSERT INTO "DiagnosticRequest" VALUES (\'d\',\'request\',NOW(),NOW(),NULL,NULL);ROLLBACK;');
    assert.equal((await db.query('SELECT * FROM "DiagnosticRequest"')).rows.length,0);
  }finally{await db.close();}
});


test("history cursor preserves reports with the same receipt time and filters errors across pages",async()=>{
 const db=memory(),service=createDeviceHealthService(db.client,db.now);
 for(let seq=1;seq<=105;seq++){const value=report();value.reportSeq=seq;value.buffer.blocked=seq%2===0;await service.ingest("TEST",token,value,"0");}
 const first=await service.read("TEST");assert.equal(first.logs.length,100);assert.ok(first.nextBefore);
 const second=await service.read("TEST",false,first.nextBefore!);assert.equal(second.logs.length,5);
 assert.equal(new Set([...first.logs,...second.logs].map(row=>row.id)).size,105);
 assert.equal((await service.read("TEST",true)).logs.length,52);
 await assert.rejects(service.read("TEST",false,"invalid-cursor"),/Invalid history cursor/);
});
