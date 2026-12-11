import assert from "node:assert/strict";
import { test } from "node:test";
import { generateKeyPairSync, sign } from "node:crypto";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { resolve, join, sep } from "node:path";
import { makeRelease } from "../tools/firmware-package.mjs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import type { PrismaClient } from "@prisma/client";
import { canonicalManifest, createFirmwareReleaseService, validateManifest, firmwareManifest } from "../server/services/firmwareReleaseService";
import { createDeviceFirmwareHandler } from "../server/routes/deviceFirmware";
import { hashSecret } from "../server/services/deviceAuthService";
import { HttpError, json } from "../server/utils/http";
const token="test-only-firmware-token-at-least-32-characters";
const keys=generateKeyPairSync("ec",{namedCurve:"prime256v1",privateKeyEncoding:{type:"pkcs8",format:"pem"},publicKeyEncoding:{type:"spki",format:"pem"}});
async function setup() {
  const root=resolve(".test-firmware");await mkdir(root,{recursive:true});
  const dir=await mkdtemp(join(root,"case-"));assert.ok(resolve(dir).startsWith(root+sep));
  const bytes=Buffer.alloc(512);bytes[0]=0xe9;bytes.writeUInt16LE(9,12);bytes.write("GridLoRaOTA-build:2026121102",80);
  const m=firmwareManifest.parse(makeRelease(bytes,"TEST",2026121102,keys.privateKey));
  return {dir,bytes,m,service:createFirmwareReleaseService(dir,keys.publicKey)};
}
test("OTA release tooling and server verify real signatures, chip, hash, device, version, atomic staging and interrupted artifacts",async()=>{
  const {dir,bytes,m,service}=await setup();
  try {
    assert.equal(await service.read("TEST"),null);
    assert.throws(()=>makeRelease(bytes,"TEST",2026121103,keys.privateKey),/build tag/);
    assert.equal(validateManifest(m,"TEST",keys.publicKey).version,2026121102);
    for(const changed of [{...m,version:m.version+1},{...m,deviceId:"OTHER"},{...m,imagePath:"https://evil.invalid/image"},{...m,maintenance:false},{...m,signature:"00".repeat(70)}])assert.throws(()=>validateManifest(changed,"TEST",keys.publicKey));
    assert.deepEqual(await service.stage(m,"TEST",bytes),{ok:true,duplicate:false});
    assert.deepEqual(await service.stage(m,"TEST",bytes),{ok:true,duplicate:true});
    const saved=(await service.read("TEST"))!;assert.deepEqual(saved.bytes,bytes);
    const truncated=bytes.subarray(0,200);await assert.rejects(service.stage(m,"TEST",truncated),/hash, size/);
    const bad=Buffer.from(bytes);bad[400]^=1;await assert.rejects(service.stage(m,"TEST",bad),/hash, size/);
    assert.deepEqual((await service.read("TEST"))!.bytes,bytes);
    const lower={...m,version:m.version-1};lower.signature=sign("sha256",Buffer.from(canonicalManifest(lower)),keys.privateKey).toString("hex");
    await assert.rejects(service.stage(lower,"TEST",bytes),/backwards/);
    const corrupt=join(dir,"TEST",`${m.sha256}.bin`);await writeFile(corrupt,bad);await assert.rejects(service.read("TEST"),/incomplete/);
    await writeFile(corrupt,bytes);assert.deepEqual((await createFirmwareReleaseService(dir,keys.publicKey).read("TEST"))!.bytes,bytes);
    assert.equal((await readFile(join(dir,"TEST","release.json"),"utf8")).includes(token),false);
  } finally {await rm(dir,{recursive:true,force:true});}
});
test("OTA HTTP only exposes manifests/images to the target device and staging to the authenticated dashboard",async()=>{
  const {dir,bytes,m,service}=await setup();const priorUser=process.env.DASHBOARD_USERNAME,priorPassword=process.env.DASHBOARD_PASSWORD;
  process.env.DASHBOARD_USERNAME="ota-test";process.env.DASHBOARD_PASSWORD="synthetic-dashboard-password-over-32-characters";
  const client={device:{findUnique:async({where}:any)=>where.hardwareId==="TEST"?{id:"d",hardwareId:"TEST",apiKeyHash:hashSecret(token),isActive:true}:null}} as unknown as PrismaClient;
  const handler=createDeviceFirmwareHandler(client,service);
  const server=createServer((req,res)=>{void handler(req,res,"TEST",req.url?.startsWith("/image")?m.sha256:undefined,req.url==="/admin").catch(e=>json(res,e instanceof HttpError?e.status:500,{error:e.message}));});
  await new Promise<void>(resolve=>server.listen(0,"127.0.0.1",resolve));const base=`http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const deviceHeaders={Authorization:"Bearer "+token};
  const adminHeaders={Authorization:"Basic "+Buffer.from(`${process.env.DASHBOARD_USERNAME}:${process.env.DASHBOARD_PASSWORD}`).toString("base64"),"Content-Type":"application/octet-stream","X-GridLoRa-Firmware":"true","X-GridLoRa-Manifest":Buffer.from(JSON.stringify(m)).toString("base64")};
  try {
    assert.equal((await fetch(base+"/?version=1")).status,401);
    assert.equal((await fetch(base+"/?version=1",{headers:deviceHeaders})).status,204);
    assert.equal((await fetch(base+"/admin",{method:"POST",headers:{...adminHeaders,"Sec-Fetch-Site":"cross-site"},body:bytes})).status,403);
    assert.equal((await fetch(base+"/admin",{method:"POST",headers:deviceHeaders,body:bytes})).status,401);
    assert.equal((await fetch(base+"/admin",{method:"POST",headers:adminHeaders,body:bytes})).status,200);
    const update=await fetch(base+"/?version=1",{headers:deviceHeaders});assert.equal(update.status,200);assert.ok(Number(update.headers.get("content-length"))>0);assert.equal((await update.json()).sha256,m.sha256);
    assert.equal((await fetch(base+`/?version=${m.version}`,{headers:deviceHeaders})).status,204);
    assert.equal((await fetch(base+"/image")).status,401);
    const image=await fetch(base+"/image",{headers:deviceHeaders});assert.equal(image.headers.get("content-length"),String(bytes.length));assert.deepEqual(Buffer.from(await image.arrayBuffer()),bytes);
  } finally {
    await new Promise<void>(resolve=>server.close(()=>resolve()));await rm(dir,{recursive:true,force:true});
    if(priorUser===undefined)delete process.env.DASHBOARD_USERNAME;else process.env.DASHBOARD_USERNAME=priorUser;
    if(priorPassword===undefined)delete process.env.DASHBOARD_PASSWORD;else process.env.DASHBOARD_PASSWORD=priorPassword;
  }
});
