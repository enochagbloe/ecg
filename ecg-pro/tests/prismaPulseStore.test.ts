import assert from "node:assert/strict";
import {test} from "node:test";
import type {PrismaClient} from "@prisma/client";
import {createPrismaPulseStore} from "../server/services/prismaPulseStore";
import {processPulseBatch} from "../server/services/pulseService";
import {hashSecret} from "../server/services/deviceAuthService";

test("actual Prisma store resolves mixed-meter batches with one history query and deduplicates an ACK retry",async()=>{
 const token="test-only-period-cache-device-token-000000";
 const device={id:"d",hardwareId:"TEST",meterConstant:1005,isActive:true,apiKeyHash:hashSecret(token)};
 let state:any=null,periodQueries=0,inserted=0;
 const events=new Map<bigint,Date>();
 const tx={$queryRaw:async()=>[device],
  meterPeriod:{findMany:async()=>{periodQueries++;return [{startSequence:26n,meterConstant:1005},{startSequence:0n,meterConstant:1000}];}},
  meterState:{findUnique:async()=>state,upsert:async({create,update}:any)=>{state=state?{...state,...update}:create;}},
  device:{update:async()=>device},
  pulseEvent:{findMany:async({where}:any)=>where.sequence.in.filter((s:bigint)=>events.has(s)).map((s:bigint)=>({sequence:s,occurredAt:events.get(s)})),
   createMany:async({data}:any)=>{for(const row of data){assert.equal(events.has(row.sequence),false);events.set(row.sequence,row.occurredAt);inserted++;}}}};
 const client={$transaction:async(work:any)=>work(tx)} as unknown as PrismaClient;
 const store=createPrismaPulseStore(client);
 const input={deviceId:"TEST",events:Array.from({length:50},(_,i)=>({sequence:i+1,timestamp:new Date(Date.UTC(2026,11,10,10,0,i)).toISOString()}))};
 const first=await processPulseBatch(store,input,token);
 assert.equal(first.ackThrough,50);assert.equal(first.acknowledged,50);assert.equal(inserted,50);
 assert.equal(periodQueries,1);assert.ok(Math.abs(first.state.energyKWh-(25/1000+25/1005))<1e-12);
 const retry=await processPulseBatch(store,input,token);
 assert.equal(retry.inserted,0);assert.equal(inserted,50);assert.equal(retry.state.totalPulses,50);assert.equal(periodQueries,1);
 await assert.rejects(processPulseBatch(store,input,"incorrect-credential"));assert.equal(periodQueries,1);
});
