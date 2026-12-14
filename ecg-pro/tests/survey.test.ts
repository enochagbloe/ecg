import { test } from "node:test";
import assert from "node:assert/strict";
import { validate, metrics, csv, survey } from "../server/routes/survey";
import q from "../libs/questions.json";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { PrismaClient } from "@prisma/client";
const input = {
  email: " TEST@EXAMPLE.COM ",
  website: "",
  accepted: true,
  answers: [
    "Residential / Home",
    "My electricity bills are too high.",
    5,
    "Estimated electricity spending.",
    "Definitely.",
    "Free only.",
  ],
};
test("survey validation, segments and CSV", () => {
  for (const [i, c] of (q.category[1] as string[]).entries()) {
    const segment = q.segments[i];
    const questions = q[segment as keyof typeof q] as [
      string,
      (string | number)[],
    ][];
    assert.equal(
      validate({ ...input, answers: [c, ...questions.map((a) => a[1][0])] })
        .customerSegment,
      segment,
    );
  }
  for (const change of [
    { email: "" },
    { email: "invalid" },
    { accepted: false },
    { website: "bot" },
    { answers: [] },
    { answers: ["Other", ...input.answers.slice(1)] },
  ])
    assert.throws(() => validate({ ...input, ...change }));
  const row = { ...validate(input), id: "1", createdAt: new Date() };
  assert.equal(row.email, "test@example.com");
  const results = metrics([
    row,
    { ...row, usefulnessRating: 1, adoptionInterest: "No." },
  ]);
  assert.equal(results["Potential customers"], 1);
  assert.equal(results["Unique emails"], 1);
  assert.equal(results["Average rating"], "3.00");
  assert.equal(results["Open to adoption"], "50.0%");
  assert.match(csv([{ ...row, email: "=formula@example.com" }]), /"'=formula/);
});
test("anonymous insights cannot read data", async () => {
  process.env.DASHBOARD_USERNAME = "test";
  process.env.DASHBOARD_PASSWORD = "a".repeat(40);
  await assert.rejects(
    survey(
      { headers: {}, method: "GET" } as IncomingMessage,
      { setHeader() {} } as unknown as ServerResponse,
      {} as PrismaClient,
      true,
    ),
    { status: 401 },
  );
});

test("public POST persists validated answers and returns only acknowledgment", async () => {
  const { Readable } = await import("node:stream");
  const origin = "https://survey.example.org";
  process.env.SURVEY_ORIGIN = origin;
  const req = Object.assign(Readable.from([JSON.stringify(input)]), {
    method: "POST",
    headers: { origin, "content-type": "application/json" },
    socket: { remoteAddress: "127.0.0.1" },
  }) as unknown as IncomingMessage;
  let saved = false;
  const db = {
    marketSurveyResponse: {
      async create({ data }: { data: unknown }) {
        assert.deepEqual(data, validate(input));
        saved = true;
        return { id: "private" };
      },
    },
  } as unknown as PrismaClient;
  let response = "";
  const res = {
    setHeader() {},
    writeHead(status: number) {
      assert.equal(status, 201);
    },
    end(body: string) {
      response = body;
    },
  } as unknown as ServerResponse;
  await survey(req, res, db, false);
  assert.ok(saved);
  assert.deepEqual(JSON.parse(response), { ok: true });
});
