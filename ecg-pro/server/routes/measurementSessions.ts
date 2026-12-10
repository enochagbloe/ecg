import type { IncomingMessage, ServerResponse } from "node:http";
import type { PrismaClient } from "@prisma/client";
import { authorizeViewer } from "../services/viewerAuthService";
import { authorizeCustomer } from "../services/customerAuthService";
import { createMeasurementSessionService } from "../services/measurementSessionService";
import { HttpError, json, readJson } from "../utils/http";

export function createMeasurementSessionsHandler(client: PrismaClient, customerAuth = authorizeCustomer) {
  const service = createMeasurementSessionService(client);
  return async (req: IncomingMessage, res: ServerResponse, id: string, customer = false) => {
    if (customer) {
      const auth = await customerAuth(req);
      if (!await client.deviceOwnership.findFirst({ where: { userId: auth.user.id, device: { hardwareId: id } } })) throw new HttpError(404, "Device not found");
    } else authorizeViewer(req, res);
    if (req.method === "GET") return json(res, 200, await service.read(id));
    if (req.method !== "POST") { res.setHeader("Allow", "GET, POST"); throw new HttpError(405, "Method not allowed"); }
    if (req.headers["sec-fetch-site"] === "cross-site" || req.headers["x-gridlora-start-fresh"] !== "true") throw new HttpError(403, "Same-origin reset confirmation required");
    if (req.headers.origin && req.headers.origin !== (process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000")) throw new HttpError(403, "Origin not allowed");
    json(res, 200, await service.start(id, await readJson(req)));
  };
}
