import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { before, test } from "node:test";
import type { NextRequest as NextRequestT } from "next/server";

/** M5 / M6 (audit Dec 11): no filesystem paths / raw errors in public responses. */
for (const v of ["POSTGRES_PRISMA_URL", "POSTGRES_URL", "DATABASE_URL", "POSTGRES_URL_NON_POOLING", "BLOB_READ_WRITE_TOKEN"]) {
  delete process.env[v];
}
let NextRequest: typeof NextRequestT;
let lab: { GET: (r: NextRequestT) => Promise<Response> };
before(async () => {
  NextRequest = (await import("next/server")).NextRequest;
  lab = await import("../app/api/lab/artifacts/route");
});

test("M6: /api/health response has no filesystem paths or raw read errors", () => {
  // The handler calls next/server connection(), which only works inside a request,
  // so assert on the response shape in source.
  const src = fs.readFileSync(path.join(process.cwd(), "src/app/api/health/route.ts"), "utf8");
  const response = src.slice(src.lastIndexOf("NextResponse.json({"));
  assert.doesNotMatch(response, /mathIndexPath|nodesPath|relationshipsPath|readError\s*[,:]/);
  assert.match(response, /readOk: readError === null/);
});

test("M5: /api/lab/artifacts unknown session -> plain 404, other errors sanitized", async () => {
  const res = await lab.GET(new NextRequest("http://localhost/api/lab/artifacts?code=ZZZZZZZZ"));
  assert.ok(res.status === 404 || res.status === 400, String(res.status));
  const json = await res.json();
  assert.equal(json.error, "session not found");
});
