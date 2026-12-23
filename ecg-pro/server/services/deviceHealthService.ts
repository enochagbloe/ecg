import { randomUUID } from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import { authenticateDevice } from "./deviceAuthService";
import { deviceHealthSchema,healthIssues } from "./deviceHealthSchema";
import { HttpError } from "../utils/http";

export const DIAGNOSTIC_RETENTION_DAYS=30;
export function createDeviceHealthService(client:PrismaClient, now=()=>new Date()) {
  return {
    async ingest(hardwareId:string,token:string,raw:unknown,backendSequence:string|null,diagnosticAgeMs=0) {
      const payload=deviceHealthSchema.parse(raw),receivedAt=now();
      return client.$transaction(async tx=>{
        const device=authenticateDevice(await tx.device.findUnique({where:{hardwareId}}),token);
        await tx.$queryRaw`SELECT "id" FROM "Device" WHERE "id"=${device.id} FOR UPDATE`;
        const id=`${device.id}:${payload.bootId}:${payload.reportSeq}`;
        const payloadJson=JSON.stringify(payload),issues=healthIssues(payload);
        const existing=await tx.deviceDiagnostic.findUnique({where:{id}});
        if(existing && existing.payloadJson!==payloadJson)throw new HttpError(409,"Diagnostic identity conflict");
        const entry=await tx.deviceDiagnostic.upsert({where:{id},update:{},create:{
          id,deviceId:device.id,bootId:payload.bootId,reportSeq:BigInt(payload.reportSeq),payloadJson,
          issuesJson:JSON.stringify(issues),hasIssues:issues.length>0,backendSequence,receivedAt,
          observedAt:new Date(receivedAt.getTime()-Math.min(diagnosticAgeMs,receivedAt.getTime())),
        }});
        if(payload.requestedId)await tx.diagnosticRequest.updateMany({where:{deviceId:device.id,id:payload.requestedId,
          fulfilledAt:null,expiresAt:{gt:receivedAt}},data:{fulfilledAt:receivedAt,reportId:id}});
        const request=await tx.diagnosticRequest.findUnique({where:{deviceId:device.id}});
        // Retention applies ONLY to this new telemetry table, never pulse data.
        if(payload.reportSeq%120===0)await tx.deviceDiagnostic.deleteMany({where:{deviceId:device.id,
          receivedAt:{lt:new Date(receivedAt.getTime()-DIAGNOSTIC_RETENTION_DAYS*86400000)}}});
        return {entry:{id:entry.id,deviceId:hardwareId,receivedAt:entry.receivedAt.toISOString(),observedAt:entry.observedAt.toISOString(),
          backendSequence:entry.backendSequence,payload,issues},
          diagnosticAccepted:true,diagnosticReportSeq:payload.reportSeq,diagnosticBootId:payload.bootId,
          diagnosticRequestId:request && !request.fulfilledAt && request.expiresAt>receivedAt ? request.id : null};
      });
    },
    async read(hardwareId:string,errorsOnly=false,before?:string) {
      const device=await client.device.findUnique({where:{hardwareId},select:{id:true}});
      if(!device)throw new HttpError(404,"Device not found");
      const parts=before?.split("~");
      const boundary=parts ? new Date(parts[0]) : null;
      const boundaryId=parts?.[1];
      if(parts && (parts.length!==2 || !boundary || !Number.isFinite(boundary.getTime()) ||
        !boundaryId || !/^[A-Za-z0-9:_-]{1,256}$/.test(boundaryId)))throw new HttpError(400,"Invalid history cursor");
      const [rows,request]=await Promise.all([
        client.deviceDiagnostic.findMany({where:{deviceId:device.id,...(errorsOnly?{hasIssues:true}:{}),
          ...(boundary && boundaryId?{OR:[{receivedAt:{lt:boundary}},{receivedAt:boundary,id:{lt:boundaryId}}]}:{})},orderBy:[{receivedAt:"desc"},{id:"desc"}],take:100}),
        client.diagnosticRequest.findUnique({where:{deviceId:device.id}}),
      ]);
      return {deviceId:hardwareId,retentionDays:DIAGNOSTIC_RETENTION_DAYS,
        logs:rows.map(r=>({id:r.id,deviceId:hardwareId,receivedAt:r.receivedAt.toISOString(),observedAt:r.observedAt.toISOString(),backendSequence:r.backendSequence,
          payload:deviceHealthSchema.parse(JSON.parse(r.payloadJson)),issues:JSON.parse(r.issuesJson)})),
        nextBefore:rows.length===100?`${rows[rows.length-1].receivedAt.toISOString()}~${rows[rows.length-1].id}`:null,
        request:request?{id:request.id,requestedAt:request.requestedAt.toISOString(),expiresAt:request.expiresAt.toISOString(),
          fulfilledAt:request.fulfilledAt?.toISOString()??null,status:request.fulfilledAt?"completed":request.expiresAt<=now()?"expired":"pending"}:null};
    },
    async request(hardwareId:string) {
      // One request per device; durable, coalesced and expiring. It never resets,
      // modifies thresholds, clears storage or changes meter measurements.
      return client.$transaction(async tx=>{
        const device=await tx.device.findUnique({where:{hardwareId},select:{id:true}});
        if(!device)throw new HttpError(404,"Device not found");
        await tx.$queryRaw`SELECT "id" FROM "Device" WHERE "id"=${device.id} FOR UPDATE`;
        const previous=await tx.diagnosticRequest.findUnique({where:{deviceId:device.id}}),time=now();
        if(previous && !previous.fulfilledAt && previous.expiresAt>time)return previous;
        if(previous && time.getTime()-previous.requestedAt.getTime()<30000)throw new HttpError(429,"Wait before requesting another report");
        const data={id:randomUUID(),requestedAt:time,expiresAt:new Date(time.getTime()+300000),fulfilledAt:null,reportId:null};
        return tx.diagnosticRequest.upsert({where:{deviceId:device.id},create:{deviceId:device.id,...data},update:data});
      });
    },
  };
}
