import { Prisma, type PrismaClient } from "@prisma/client";
import { z } from "zod";
import { HttpError } from "../utils/http";

export const startFreshSchema = z.object({
  requestId: z.string().uuid(),
  label: z.string().trim().min(1).max(120),
  confirm: z.literal(true),
}).strict();

type SessionRow = { id: string; label: string; startedAt: Date; startSequence: bigint; lifetimePulsesAtStart: bigint };
const serialize = (s: SessionRow) => ({ ...s, startedAt: s.startedAt.toISOString(),
  startSequence: String(s.startSequence), lifetimePulsesAtStart: String(s.lifetimePulsesAtStart) });

export function createMeasurementSessionService(client: PrismaClient) {
  return {
    async start(hardwareId: string, input: unknown) {
      const parsed = startFreshSchema.safeParse(input);
      if (!parsed.success) throw new HttpError(400, "Confirm the reset and provide a name and request ID");
      const v = parsed.data;
      return client.$transaction(async tx => {
        // Serialize the boundary with ingestion, without changing its ledger or ACK head.
        const [d] = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT id FROM "Device" WHERE "hardwareId"=${hardwareId} FOR UPDATE`);
        if (!d) throw new HttpError(404, "Device not found");
        const [existing] = await tx.$queryRaw<(SessionRow & { deviceId: string })[]>(Prisma.sql`SELECT * FROM "MeasurementSession" WHERE id=${v.requestId}`);
        if (existing) {
          if (existing.deviceId !== d.id || existing.label !== v.label) throw new HttpError(409, "Reset request ID already used");
          return { ok: true, duplicate: true, session: serialize(existing) };
        }
        const [s] = await tx.$queryRaw<SessionRow[]>(Prisma.sql`
          INSERT INTO "MeasurementSession" (id,"deviceId",label,"startedAt","startSequence","lifetimePulsesAtStart")
          SELECT ${v.requestId},${d.id},${v.label},clock_timestamp(),coalesce(m."lastSequence",0),coalesce(m."totalPulses",0)
          FROM (SELECT 1) seed LEFT JOIN "MeterState" m ON m."deviceId"=${d.id}
          RETURNING *`);
        return { ok: true, duplicate: false, session: serialize(s) };
      }, { maxWait: 10_000, timeout: 10_000 });
    },
    async read(hardwareId: string) {
      return client.$transaction(async tx => {
        const [d] = await tx.$queryRaw<{ id: string; meterConstant: number }[]>(Prisma.sql`SELECT id,"meterConstant" FROM "Device" WHERE "hardwareId"=${hardwareId}`);
        if (!d) throw new HttpError(404, "Device not found");
        const history = await tx.$queryRaw<SessionRow[]>(Prisma.sql`SELECT * FROM "MeasurementSession" WHERE "deviceId"=${d.id} ORDER BY "startedAt" DESC,id DESC LIMIT 20`);
        if (!history.length) return { deviceId: hardwareId, current: null, history: [] };
        const s = history[0];
        // Both bounds matter: retries/late pre-reset uploads remain historical.
        // Meter constants are resolved by immutable sequence periods, not today's setting.
        const [totals] = await tx.$queryRaw<{ pulseCount: number; energyKWh: number; lastPulseAt: Date | null }[]>(Prisma.sql`
          SELECT count(*)::float8 AS "pulseCount",coalesce(sum(1.0/coalesce(p."meterConstant",${d.meterConstant})),0)::float8 AS "energyKWh",max(e."occurredAt") AS "lastPulseAt"
          FROM "PulseEvent" e LEFT JOIN LATERAL (
            SELECT "meterConstant" FROM "MeterPeriod" WHERE "deviceId"=e."deviceId" AND "startSequence"<=e.sequence
            ORDER BY "startSequence" DESC,revision DESC LIMIT 1
          ) p ON true WHERE e."deviceId"=${d.id} AND e.sequence>${s.startSequence} AND e."occurredAt">=${s.startedAt}`);
        return { deviceId: hardwareId, current: { ...serialize(s), ...totals, lastPulseAt: totals.lastPulseAt?.toISOString() ?? null }, history: history.map(serialize) };
      }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
    },
  };
}
