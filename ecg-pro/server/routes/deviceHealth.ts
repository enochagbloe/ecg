import type { IncomingMessage,ServerResponse } from "node:http";
import { prisma } from "../../libs/prisma";
import { authorizeViewer } from "../services/viewerAuthService";
import { createDeviceHealthService } from "../services/deviceHealthService";
import { HttpError,json,readJson } from "../utils/http";
export function createDeviceHealthHandler(client=prisma) {
  const service=createDeviceHealthService(client);
  return async(req:IncomingMessage,res:ServerResponse,id:string)=>{
    authorizeViewer(req,res);
    if(req.method==="GET") {
      const params=new URL(req.url!,"http://localhost").searchParams;
      return json(res,200,await service.read(id,params.get("errors")==="1",params.get("before")??undefined));
    }
    if(req.method!=="POST"){res.setHeader("Allow","GET, POST");throw new HttpError(405,"Method not allowed");}
    if(req.headers["sec-fetch-site"]==="cross-site" || req.headers["x-gridlora-action"]!=="diagnostic-report")
      throw new HttpError(403,"Same-origin diagnostic request required");
    const body=await readJson(req);
    if(!body || typeof body!=="object" || Object.keys(body).length)throw new HttpError(400,"Expected empty request object");
    return json(res,202,{request:await service.request(id)});
  };
}
export const deviceHealth=createDeviceHealthHandler();
