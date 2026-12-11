import { createHash, verify } from "node:crypto";
import { mkdir, open, readFile, rename, unlink } from "node:fs/promises";
import { join, resolve } from "node:path";
import { z } from "zod";
import { HttpError } from "../utils/http";

export const firmwareManifest = z.object({
  target: z.literal("esp32s3"), maintenance: z.literal(true),
  deviceId: z.string().min(1).max(128).regex(/^[A-Za-z0-9_-]+$/),
  version: z.number().int().positive().max(4294967295),
  size: z.number().int().min(256).max(0x140000),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  imagePath: z.string().max(255), signature: z.string().regex(/^[a-f0-9]{128,160}$/),
}).strict();
export type FirmwareManifest = z.infer<typeof firmwareManifest>;
export const canonicalManifest = (m: FirmwareManifest) => `GridLoRaOTA1\nesp32s3\nmaintenance\n${m.deviceId}\n${m.version}\n${m.size}\n${m.sha256}\n${m.imagePath}\n`;

export function validateManifest(input: unknown, deviceId: string, key: string): FirmwareManifest {
  const parsed=firmwareManifest.safeParse(input);
  if(!parsed.success) throw new HttpError(400,"Invalid firmware manifest");
  const m=parsed.data;
  if(m.deviceId!==deviceId || m.imagePath!==`/api/v1/device/firmware/image/${deviceId}/${m.sha256}.bin` ||
     !verify("sha256",Buffer.from(canonicalManifest(m)),key,Buffer.from(m.signature,"hex"))) throw new HttpError(400,"Firmware signature or target mismatch");
  return m;
}
const missing = (e: unknown) => (e as NodeJS.ErrnoException).code === "ENOENT";
// Release artifacts contain provisioned device credentials: never serve publicly
// or commit them to the Git repository. Routes authenticate before calling here.
export function createFirmwareReleaseService(directory: string, key: string) {
  const root=resolve(directory);
  async function durable(path: string, data: Buffer | string) {
    const file=await open(path,"wx",0o600);
    try { await file.writeFile(data); await file.sync(); } finally { await file.close(); }
  }
  async function read(deviceId: string) {
    if(!/^[A-Za-z0-9_-]{1,128}$/.test(deviceId))throw new HttpError(400,"Invalid device ID");
    try {
      const m=validateManifest(JSON.parse(await readFile(join(root,deviceId,"release.json"),"utf8")),deviceId,key);
      const bytes=await readFile(join(root,deviceId,`${m.sha256}.bin`));
      if(bytes.length!==m.size || createHash("sha256").update(bytes).digest("hex")!==m.sha256)throw new HttpError(503,"Firmware artifact is incomplete");
      return { manifest:m, bytes };
    } catch(e) { if(missing(e))return null;throw e; }
  }
  return {
    read,
    async stage(input: unknown, deviceId: string, bytes: Buffer) {
      const m=validateManifest(input,deviceId,key);
      if(bytes.length!==m.size || bytes[0]!==0xe9 || bytes.readUInt16LE(12)!==9 ||
         createHash("sha256").update(bytes).digest("hex")!==m.sha256)throw new HttpError(400,"Firmware image hash, size or chip mismatch");
      const current=await read(deviceId);
      if(current && m.version<current.manifest.version)throw new HttpError(409,"Firmware version cannot go backwards");
      if(current && m.version===current.manifest.version) {
        if(m.sha256!==current.manifest.sha256)throw new HttpError(409,"Firmware version already identifies another image");
        return {ok:true,duplicate:true};
      }
      const dir=join(root,deviceId);await mkdir(dir,{recursive:true,mode:0o700});
      const unique=globalThis.crypto.randomUUID(), imageTemp=join(dir,`.${unique}.bin`), manifestTemp=join(dir,`.${unique}.json`);
      try {
        await durable(imageTemp,bytes);await rename(imageTemp,join(dir,`${m.sha256}.bin`));
        await durable(manifestTemp,JSON.stringify(m));await rename(manifestTemp,join(dir,"release.json"));
        // Linux deployment: persist directory entries after atomic manifest publish.
        let directoryHandle;try { directoryHandle=await open(dir,"r");await directoryHandle.sync(); } catch(e) { if(process.platform!=="win32")throw e; } finally { await directoryHandle?.close(); }
      } finally { await unlink(imageTemp).catch(()=>undefined);await unlink(manifestTemp).catch(()=>undefined); }
      return {ok:true,duplicate:false};
    },
  };
}
