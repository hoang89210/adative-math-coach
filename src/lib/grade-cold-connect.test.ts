import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import type { NextRequest as NextRequestT } from "next/server";
import { startScratchPg, type ScratchPg } from "./testing/scratch-pg";

/**
 * Grade 503 regression (QA on ce18beb: POST /api/diagnostic/grade 503 on 6/10
 * calls in ~1.5-2.7s while /api/health was okDb: true).
 *
 * The grade route first runs the request rate limiter, which caps its DB calls
 * at 1.5s. Through a proxy that delays new connections by 2s (a cold
 * cross-region connect), that cap fired and marked the whole DB unavailable
 * for 5s, so the session save right after failed fast with 503.
 *
 * Throwaway local Postgres behind a local TCP delay proxy; skipped when no
 * Postgres binaries exist.
 */

let pg: ScratchPg | null = null;
let proxy: net.Server | null = null;
let delayMs = 0;
const sockets = new Set<net.Socket>();

function startDelayProxy(targetPort: number): Promise<number> {
  return new Promise((resolve) => {
    proxy = net.createServer((client) => {
      sockets.add(client);
      client.on("error", () => undefined);
      const wait = delayMs;
      setTimeout(() => {
        if (client.destroyed) return;
        const upstream = net.connect(targetPort, "127.0.0.1");
        sockets.add(upstream);
        upstream.on("error", () => client.destroy());
        client.on("close", () => upstream.destroy());
        upstream.on("close", () => client.destroy());
        client.pipe(upstream);
        upstream.pipe(client);
      }, wait);
    });
    proxy.listen(0, "127.0.0.1", () => resolve((proxy!.address() as net.AddressInfo).port));
  });
}

let NextRequest: typeof NextRequestT;
let gradeRoute: { POST: (req: NextRequestT) => Promise<Response> };
let dbClient: typeof import("./db/client");
let rl: typeof import("./pin-rate-limit");

before(async () => {
  pg = await startScratchPg();
  if (!pg) return;
  const targetPort = Number(new URL(pg.url).port);
  const proxyPort = await startDelayProxy(targetPort);
  process.env.POSTGRES_URL = "postgres://postgres@127.0.0.1:" + proxyPort + "/postgres?sslmode=disable";
  delete process.env.DATABASE_URL;
  delete process.env.POSTGRES_PRISMA_URL;
  delete process.env.POSTGRES_URL_NON_POOLING;
  delete process.env.AMC_DATABASE_URL;
  delete process.env.BLOB_READ_WRITE_TOKEN;
  process.env.OPENAI_API_KEY = process.env.OPENAI_API_KEY || "sk-test-not-used";
  const migrations = path.join(process.cwd(), "supabase/migrations");
  const { Client } = await import("pg");
  const raw = new Client({ connectionString: pg.url });
  await raw.connect();
  for (const f of fs.readdirSync(migrations).filter((f) => f.endsWith(".sql")).sort()) {
    await raw.query(fs.readFileSync(path.join(migrations, f), "utf8"));
  }
  await raw.end();
  NextRequest = (await import("next/server")).NextRequest;
  gradeRoute = await import("../app/api/diagnostic/grade/route");
  generate = await import("../app/api/diagnostic/generate/route");
  dbClient = await import("./db/client");
  rl = await import("./pin-rate-limit");
});

after(async () => {
  if (!pg) return;
  await dbClient.getPool().end().catch(() => undefined);
  for (const s of sockets) s.destroy();
  proxy?.close();
  pg.stop();
});

describe("grade route with a slow cold DB connect", () => {
  test("a rate-limit cap timeout on a cold connect does not 503 the grade", async (t) => {
    if (!pg) return t.skip("no local postgres binaries");
    const { sealAnswerKey } = await import("./answer-key");
    const questions = [0, 1, 2, 3, 4, 5].map((i) => ({
      id: "q" + i,
      question: "Fixture item number " + i + ": choose the option marked C.",
      type: "multiple_choice" as const,
      options: ["A) 1", "B) 2", "C) 3", "D) 4"],
      correct_answer: "C) 3",
      target_component_id: "c" + i,
      explanation: "",
    }));
    const answerKey = sealAnswerKey("4", questions);
    dbClient.setDbUnavailableUntilForTests(0);

    // Cold connect: every new connection is delayed by 2s (> 1.5s rate-limit cap).
    delayMs = 2_000;
    const started = Date.now();
    const res = await gradeRoute.POST(
      new NextRequest("http://localhost/api/diagnostic/grade", {
        method: "POST",
        headers: { "content-type": "application/json", "x-forwarded-for": "203.0.113.77" },
        body: JSON.stringify({
          grade: "4",
          questions,
          answerKey,
          answers: questions.map((q) => ({ questionId: q.id, answer: "C) 3" })),
        }),
      }),
    );
    const body = await res.json();
    assert.equal(res.status, 200, "grade returned " + res.status + " " + JSON.stringify(body) + " after " + (Date.now() - started) + "ms");
    assert.equal((body.result ?? body).score, 6, JSON.stringify(body));
  });

  test("the rate limiter's own 1.5s cap does not start the global DB cooldown", async (t) => {
    if (!pg) return t.skip("no local postgres binaries");
    dbClient.setDbUnavailableUntilForTests(0);
    // Drop pooled connections so the next call pays the delayed connect again.
    delayMs = 2_000;
    const r = await rl.consumeRequestRateLimit([{ key: "test:cold:cap", max: 60 }]);
    assert.equal(typeof r.limited, "boolean");
    delayMs = 0;
    // DB is healthy: a normal query must not be refused by the fail-fast cooldown.
    await assert.doesNotReject(() => dbClient.dbQuery("select 1 as ok"));
  });
});

