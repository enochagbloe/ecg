import assert from "node:assert/strict";
import {test} from "node:test";
import type {PrismaClient} from "@prisma/client";
import {createPrismaPulseStore} from "../server/services/prismaPulseStore";
import {processPulseBatch,expandCompactBatch,compactPulseSchema} from "../server/services/pulseService";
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
 const compact={deviceId:"TEST",firstSequence:1,timestamps:input.events.map(e=>Date.parse(e.timestamp))};
 const retry=await processPulseBatch(store,expandCompactBatch(compact),token);
 assert.equal(retry.inserted,0);assert.equal(inserted,50);assert.equal(retry.state.totalPulses,50);assert.equal(periodQueries,1);
 await assert.rejects(processPulseBatch(store,expandCompactBatch({...compact,timestamps:[compact.timestamps[0]+1,...compact.timestamps.slice(1)]}),token),/conflict/);
 assert.equal(inserted,50);
 await assert.rejects(processPulseBatch(store,input,"incorrect-credential"));assert.equal(periodQueries,1);
});

test("compact wire validation rejects excess, unsafe or malformed identities and preserves millisecond timestamps",()=>{
 const value={deviceId:"TEST",firstSequence:123,timestamps:[1795435200123,1795435200299]};
 assert.deepEqual(expandCompactBatch(value).events,[{sequence:123,timestamp:"2026-11-23T12:00:00.123Z"},{sequence:124,timestamp:"2026-11-23T12:00:00.299Z"}]);
 for(const bad of [{...value,timestamps:Array(51).fill(value.timestamps[0])},{...value,firstSequence:Number.MAX_SAFE_INTEGER},{...value,timestamps:[0]},{...value,timestamps:["1795435200123"]},{...value,pulse:1}])assert.equal(compactPulseSchema.safeParse(bad).success,false);
});
