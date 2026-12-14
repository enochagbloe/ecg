import type { IncomingMessage, ServerResponse } from "node:http";
import type { MarketSurveyResponse as Row, PrismaClient } from "@prisma/client";
import { z } from "zod";
import data from "../../libs/questions.json";
import { HttpError, json, readJson } from "../utils/http";
import { authorizeViewer } from "../services/viewerAuthService";

const schema = z
  .object({
    email: z.string().trim().toLowerCase().max(254).email(),
    answers: z.tuple([
      z.string(),
      z.string(),
      z.number().int().min(1).max(5),
      z.string(),
      z.string(),
      z.string(),
    ]),
    accepted: z.literal(true),
    website: z.literal(""),
  })
  .strict();

export function validate(body: unknown) {
  const parsed = schema.safeParse(body);
  if (!parsed.success)
    throw new HttpError(400, "Check your answers, email and acknowledgment.");
  const { answers, email } = parsed.data;
  const [
    customerCategory,
    challenge,
    usefulnessRating,
    preferredFeature,
    adoptionInterest,
    pricingPreference,
  ] = answers;
  const index = (data.category[1] as string[]).indexOf(customerCategory);
  const customerSegment = data.segments[index];
  const questions = data[customerSegment as keyof typeof data] as [
    string,
    (string | number)[],
  ][];
  if (
    !questions ||
    questions.some(([, options], i) => !options.includes(answers[i + 1]))
  )
    throw new HttpError(400, "Invalid answer for this category.");
  return {
    customerCategory,
    customerSegment,
    challenge,
    usefulnessRating,
    preferredFeature,
    adoptionInterest,
    pricingPreference,
    email,
    privacyAcknowledged: true,
  };
}
const attempts = new Map<string, number>();
let start = 0;
function limit(ip: string) {
  if (Date.now() - start >= 600000) {
    attempts.clear();
    start = Date.now();
  }
  const count = attempts.get(ip) || 0;
  if (count >= 20 || (!count && attempts.size >= 10000))
    throw new HttpError(429, "Please try later.");
  attempts.set(ip, count + 1);
}
const escape = (s: string) =>
  s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
function interest(r: Row) {
  const questions = data[r.customerSegment as keyof typeof data] as [
    string,
    string[],
  ][];
  return questions[3][1].indexOf(r.adoptionInterest);
}
export function metrics(rows: Row[]) {
  const n = rows.length;
  const pct = (count: number) =>
    n ? ((100 * count) / n).toFixed(1) + "%" : "—";
  const strong = rows.filter((r) => interest(r) === 0);
  return {
    Responses: n,
    "Unique emails": new Set(rows.map((r) => r.email)).size,
    "Average rating": n
      ? (rows.reduce((a, r) => a + r.usefulnessRating, 0) / n).toFixed(2)
      : "—",
    "Potential customers": new Set(strong.map((r) => r.email)).size,
    "Rated 4 or 5": pct(rows.filter((r) => r.usefulnessRating >= 4).length),
    "Open to adoption": pct(
      rows.filter((r) => [0, 1].includes(interest(r))).length,
    ),
  };
}
const fields = [
  "createdAt",
  "email",
  "customerCategory",
  "customerSegment",
  "challenge",
  "usefulnessRating",
  "preferredFeature",
  "adoptionInterest",
  "pricingPreference",
] as const;
export function csv(rows: Row[]) {
  function cell(v: string | Date | number) {
    const s = v instanceof Date ? v.toISOString() : String(v);
    return (
      '"' + (/^[\s]*[=+@-]/.test(s) ? "'" : "") + s.replaceAll('"', '""') + '"'
    );
  }
  return [
    fields.join(","),
    ...rows.map((r) => fields.map((k) => cell(r[k])).join(",")),
  ].join("\r\n");
}
function report(rows: Row[], email: string, category: string) {
  function group(title: string, key: (r: Row) => string, list = rows) {
    const counts = new Map<string, number>();
    for (const r of list) counts.set(key(r), (counts.get(key(r)) || 0) + 1);
    return (
      "<section><h2>" +
      title +
      "</h2>" +
      ([...counts]
        .sort((a, b) =>
          title.startsWith("Daily") ? b[0].localeCompare(a[0]) : b[1] - a[1],
        )
        .map(([k, v]) => "<p>" + escape(k) + " <b>" + v + "</b></p>")
        .join("") || "No responses") +
      "</section>"
    );
  }
  return `<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><title>GridLoRa · Market insights</title>
 <style>body{margin:auto;max-width:1100px;padding:4vw;background:#f3f7ff;color:#102444;font:16px/1.5 system-ui}article{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,280px),1fr));gap:14px}section,details{background:white;padding:18px;border-radius:12px;margin:10px 0;overflow-wrap:anywhere}input,select,button{max-width:100%;box-sizing:border-box;font:inherit;padding:10px;margin:4px}b{color:#225aea}summary{cursor:pointer}h2{font-size:18px}</style>
 <a href="/">GridLoRa dashboard</a><h1>Market insights</h1>
 <form method=post><input name=email placeholder="Search email" aria-label="Search email" value="${escape(email)}"><select aria-label="Category" name=category><option value="">All categories</option>${(data.category[1] as string[]).map((c) => "<option " + (category === c ? "selected" : "") + ">" + escape(c) + "</option>").join("")}</select><button>Filter</button><button name=export value=csv>Export CSV</button></form>
 <p>All figures reflect the current filters. Strong interest counts the first adoption choice. Potential customers are unique emails with strong interest. Openness includes the first two choices, including conditional interest. These are research signals, not purchases.</p>
 <article>${Object.entries(metrics(rows))
   .map(([k, v]) => "<section>" + k + "<h2>" + v + "</h2></section>")
   .join("")}</article>
 <article>${group("Customer categories", (r) => r.customerCategory)}${group("Daily responses · UTC", (r) => r.createdAt.toISOString().slice(0, 10))}${group("Requested features", (r) => r.preferredFeature)}${group("Electricity challenges", (r) => r.challenge)}
 ${[...new Set(data.segments)]
   .map((s) =>
     group(
       s + " · monthly pricing",
       (r) => r.pricingPreference,
       rows.filter((r) => r.customerSegment === s),
     ),
   )
   .join("")}</article>
 <h2>Responses</h2>${rows.map((r) => "<details><summary>" + escape(r.email) + (interest(r) === 0 ? " · Strong interest" : "") + "</summary>" + fields.map((k) => "<p>" + k + " · " + escape(String(r[k])) + "</p>").join("") + "</details>").join("")}`;
}
export async function survey(
  req: IncomingMessage,
  res: ServerResponse,
  db: PrismaClient,
  admin: boolean,
) {
  res.setHeader("Cache-Control", "private, no-store");
  if (admin) {
    authorizeViewer(req, res);
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; form-action 'self'",
    );
    res.setHeader("Referrer-Policy", "no-referrer");
    let body = "";
    if (req.method === "POST") {
      if (req.headers["sec-fetch-site"] !== "same-origin")
        throw new HttpError(403, "Use dashboard filters");
      for await (const chunk of req) {
        body += chunk;
        if (body.length > 2048) throw new HttpError(413, "Filter too long");
      }
    } else if (req.method !== "GET")
      throw new HttpError(405, "Unsupported method");
    const filter = new URLSearchParams(body);
    const email = (filter.get("email") || "").trim().toLowerCase(),
      category = filter.get("category") || "";
    const rows = await db.marketSurveyResponse.findMany({
      where: {
        customerCategory: category || undefined,
        email: { contains: email.replace(/[\\%_]/g, "\\$&") },
      },
      orderBy: { createdAt: "desc" },
    });
    if (filter.get("export") === "csv") {
      res.setHeader(
        "Content-Disposition",
        'attachment; filename="gridlora-research.csv"',
      );
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.end(csv(rows));
    } else {
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.end(report(rows, email, category));
    }
    return;
  }
  const origin = process.env.SURVEY_ORIGIN ?? "https://ecg-pro.onrender.com";
  if (!origin || req.headers.origin !== origin)
    throw new HttpError(403, "Survey origin unavailable");
  res.setHeader("Access-Control-Allow-Origin", origin);
  res.setHeader("Vary", "Origin");
  if (req.method === "OPTIONS") {
    res.setHeader("Access-Control-Allow-Methods", "POST");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");
    res.writeHead(204);
    res.end();
    return;
  }
  if (req.method !== "POST") throw new HttpError(405, "POST required");
  limit(req.socket.remoteAddress || "unknown");
  await db.marketSurveyResponse.create({
    data: validate(await readJson(req)),
    select: { id: true },
  });
  json(res, 201, { ok: true });
}

