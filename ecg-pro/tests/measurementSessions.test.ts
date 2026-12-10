import assert from "node:assert/strict";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { Prisma, type PrismaClient } from "@prisma/client";
import { readFileSync, readdirSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { createMeasurementSessionService } from "../server/services/measurementSessionService";
import { createMeasurementSessionsHandler } from "../server/routes/measurementSessions";
import { HttpError, json } from "../server/utils/http";

async function fixture() {
  const db = new PGlite();
  for (const dir of readdirSync("prisma/migrations").filter(n => n.startsWith("20")).sort())
    await db.exec(readFileSync(`prisma/migrations/${dir}/migration.sql`, "utf8"));
  await db.exec(`INSERT INTO "Device" (id,"hardwareId","apiKeyHash","meterConstant","updatedAt") VALUES ('d','TEST','${'a'.repeat(64)}',1000,now()),('other','OTHER','${'b'.repeat(64)}',1000,now());
    INSERT INTO "CustomerUser" (id,"fullName",email,"passwordHash","updatedAt") VALUES ('u','Test','test@example.invalid','test-only',now());
    INSERT INTO "DeviceOwnership" (id,"userId","deviceId") VALUES ('o','u','d');
    INSERT INTO "PulseEvent" (id,"deviceId",sequence,"occurredAt") VALUES ('old','d',500,now()-interval '1 hour');
    INSERT INTO "MeterState" ("deviceId","totalPulses","lastSequence","updatedAt") VALUES ('d',1,500,now());`);
  let serial = Promise.resolve();
  const client = {
    $transaction: (work: (tx: unknown) => Promise<unknown>) => {
      const pending = serial.then(() => db.transaction(async tx => work({
        $queryRaw: async (sql: Prisma.Sql) => (await tx.query(sql.text, sql.values)).rows,
      })));
      serial = pending.then(() => undefined, () => undefined); return pending;
    },
    deviceOwnership: { findFirst: async () => null },
  } as unknown as PrismaClient;
  return { db, client, api: createMeasurementSessionService(client) };
}

test("Start fresh uses real migrations and SQL, preserves account, ledger and sequence, excludes late backlog and handles retry/new runs", async () => {
  const { db, api, client } = await fixture();
  try {
    const snapshot = async () => (await db.query(`SELECT row_to_json(m) AS state FROM "MeterState" m WHERE "deviceId"='d'`)).rows;
    const original = await snapshot();
    assert.equal((await api.read("TEST")).current, null);
    const request = { requestId: randomUUID(), label: "On-site test", confirm: true };
    const [first, retry] = await Promise.all([api.start("TEST", request), api.start("TEST", request)]);
    assert.equal(first.duplicate, false); assert.equal(retry.duplicate, true);
    assert.deepEqual(await snapshot(), original);
    assert.equal((await api.read("TEST")).current!.pulseCount, 0);
    await assert.rejects(api.start("OTHER", request), /already used/);
    await assert.rejects(api.start("TEST", { ...request, label: "Changed" }), /already used/);
    await assert.rejects(api.start("TEST", { ...request, confirm: false }), /Confirm/);
    await assert.rejects(api.start("MISSING", { ...request, requestId: randomUUID() }), /not found/);
    const start = first.session.startedAt;
    // A late pre-reset event has a newer sequence but must stay out of the new run.
    await db.query(`INSERT INTO "PulseEvent" (id,"deviceId",sequence,"occurredAt") VALUES ('late','d',501,$1::timestamptz-interval '1 second'),('new1','d',502,$1::timestamptz+interval '1 second')`, [start]);
    await db.exec(`INSERT INTO "MeterPeriod" (id,"deviceId","startSequence","meterConstant",label,"confirmedBootId") VALUES ('changed','d',503,1005,'Replacement','boot');`);
    await db.query(`INSERT INTO "PulseEvent" (id,"deviceId",sequence,"occurredAt") VALUES ('new2','d',503,$1::timestamptz+interval '2 seconds')`, [start]);
    const current = (await api.read("TEST")).current!;
    assert.equal(current.pulseCount, 2); assert.ok(Math.abs(current.energyKWh - (1/1000+1/1005)) < 1e-12);
    await db.query(`INSERT INTO "PulseEvent" (id,"deviceId",sequence,"occurredAt") VALUES ('duplicate','d',503,$1::timestamptz+interval '2 seconds') ON CONFLICT DO NOTHING`, [start]);
    assert.equal((await api.read("TEST")).current!.pulseCount, 2);
    await db.exec(`UPDATE "MeterState" SET "totalPulses"=4,"lastSequence"=503 WHERE "deviceId"='d'`);
    const beforeSecond = await snapshot();
    await api.start("TEST", { ...request, requestId: randomUUID(), label: "Second run" });
    const second = await api.read("TEST");
    assert.equal(second.current!.pulseCount, 0); assert.equal(second.history.length, 2);
    assert.deepEqual(await snapshot(), beforeSecond);
    assert.equal((await db.query<{n:number}>(`SELECT count(*)::int AS n FROM "PulseEvent"`)).rows[0].n, 4);
    assert.equal((await db.query<{n:number}>(`SELECT count(*)::int AS n FROM "DeviceOwnership" JOIN "CustomerUser" ON "CustomerUser".id="DeviceOwnership"."userId"`)).rows[0].n, 1);
    // Durable session survives a fresh service instance; restart never resets it.
    assert.equal((await createMeasurementSessionService(client).read("TEST")).current!.id, second.current!.id);
  } finally { await db.close(); }
});

test("Start fresh HTTP requires viewer authentication, owner access, JSON, explicit confirmation and same-origin custom header", async () => {
  const { db, client } = await fixture();
  const oldUser=process.env.DASHBOARD_USERNAME, oldPassword=process.env.DASHBOARD_PASSWORD;
  process.env.DASHBOARD_USERNAME="session-test"; process.env.DASHBOARD_PASSWORD="synthetic-session-test-password-over-32-characters";
  const handler = createMeasurementSessionsHandler(client, async () => ({ user: { id: "wrong-owner" } }) as never);
  const server = createServer((req,res) => { void handler(req,res,"TEST",req.url==="/customer").catch(e=>json(res,e instanceof HttpError?e.status:500,{error:e.message})); });
  await new Promise<void>(resolve=>server.listen(0,"127.0.0.1",resolve));
  const url=`http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const headers={Authorization:"Basic "+Buffer.from(`${process.env.DASHBOARD_USERNAME}:${process.env.DASHBOARD_PASSWORD}`).toString("base64"),"Content-Type":"application/json","X-GridLoRa-Start-Fresh":"true"};
  const body=JSON.stringify({requestId:randomUUID(),label:"HTTP run",confirm:true});
  try {
    assert.equal((await fetch(url)).status,401);
    assert.equal((await fetch(url+"/customer",{method:"POST",headers,body})).status,404);
    assert.equal((await fetch(url,{method:"DELETE",headers})).status,405);
    assert.equal((await fetch(url,{method:"POST",headers:{...headers,"Sec-Fetch-Site":"cross-site"},body})).status,403);
    assert.equal((await fetch(url,{method:"POST",headers:{...headers,Origin:"https://wrong.invalid"},body})).status,403);
    assert.equal((await fetch(url,{method:"POST",headers:{...headers,"X-GridLoRa-Start-Fresh":"false"},body})).status,403);
    assert.equal((await fetch(url,{method:"POST",headers,body:JSON.stringify({requestId:randomUUID(),label:"No",confirm:false})})).status,400);
    assert.equal((await fetch(url,{method:"POST",headers,body})).status,200);
    assert.equal((await fetch(url,{method:"POST",headers,body})).status,200);
    const read=await fetch(url,{headers}); assert.equal(read.status,200); assert.equal((await read.json()).history.length,1);
  } finally {
    await new Promise<void>(resolve=>server.close(()=>resolve())); await db.close();
    if(oldUser===undefined)delete process.env.DASHBOARD_USERNAME;else process.env.DASHBOARD_USERNAME=oldUser;
    if(oldPassword===undefined)delete process.env.DASHBOARD_PASSWORD;else process.env.DASHBOARD_PASSWORD=oldPassword;
  }
});
