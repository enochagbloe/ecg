import type { IncomingMessage, ServerResponse } from "node:http";
import type { PrismaClient } from "@prisma/client";
import { authorizeViewer } from "../services/viewerAuthService";
import { authenticateDevice, bearerToken } from "../services/deviceAuthService";
import { createFirmwareReleaseService } from "../services/firmwareReleaseService";
import { HttpError, json } from "../utils/http";

export function createDeviceFirmwareHandler(client: PrismaClient, releases: ReturnType<typeof createFirmwareReleaseService>) {
  let staging=false;
  return async (req: IncomingMessage,res: ServerResponse,deviceId: string,imageHash?: string,admin=false) => {
    const device=await client.device.findUnique({where:{hardwareId:deviceId}});
    if(admin)authorizeViewer(req,res);else authenticateDevice(device,bearerToken(req.headers.authorization));
    if(!device)throw new HttpError(404,"Device not found");
    if(admin) {
      if(req.method!=="POST")throw new HttpError(405,"Method not allowed");
      if(req.headers["x-gridlora-firmware"]!=="true" || req.headers["sec-fetch-site"]==="cross-site" ||
         (req.headers.origin && req.headers.origin!==(process.env.NEXT_PUBLIC_APP_URL||"http://localhost:3000")))throw new HttpError(403,"Same-origin firmware approval required");
      if(req.headers["content-type"]!=="application/octet-stream" || req.headers["content-encoding"])throw new HttpError(415,"Uncompressed firmware image required");
      const raw=req.headers["x-gridlora-manifest"];
      if(typeof raw!=="string" || raw.length>2000)throw new HttpError(400,"Signed manifest required");
      let manifest: unknown;try { manifest=JSON.parse(Buffer.from(raw,"base64").toString("utf8")); } catch {throw new HttpError(400,"Invalid signed manifest");}
      if(staging)throw new HttpError(429,"A firmware release is already being staged");
      staging=true;
      try {
        const chunks:Buffer[]=[];let size=0;
        for await(const chunk of req.iterator({destroyOnReturn:false})) {
          const b=Buffer.from(chunk);size+=b.length;
          if(size>0x140000){res.setHeader("Connection","close");throw new HttpError(413,"Firmware exceeds app slot");}chunks.push(b);
        }
        return json(res,200,await releases.stage(manifest,deviceId,Buffer.concat(chunks)));
      } finally {staging=false;}
    }
    if(req.method!=="GET")throw new HttpError(405,"Method not allowed");
    const release=await releases.read(deviceId);
    if(imageHash) {
      if(!release || release.manifest.sha256!==imageHash)throw new HttpError(404,"Firmware image not found");
      res.writeHead(200,{"Content-Type":"application/octet-stream","Content-Length":release.bytes.length,"Cache-Control":"private, no-store"});res.end(release.bytes);return;
    }
    const version=new URL(req.url!,"http://localhost").searchParams.get("version");
    if(!version || !/^\d{1,10}$/.test(version)||Number(version)>4294967295)throw new HttpError(400,"Current firmware version required");
    if(!release || release.manifest.version<=Number(version)){res.writeHead(204,{"Cache-Control":"no-store"});res.end();return;}
    const payload=JSON.stringify(release.manifest);
    res.writeHead(200,{"Content-Type":"application/json; charset=utf-8","Content-Length":Buffer.byteLength(payload),"Cache-Control":"private, no-store"});res.end(payload);
  };
}
