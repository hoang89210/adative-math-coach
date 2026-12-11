import assert from "node:assert/strict";
import { before, test } from "node:test";
import type { NextRequest as NextRequestT } from "next/server";
import { SESSION_LOOKUP_PER_IP, isShortSessionRef } from "./session-lookup-limit";

/** H5 (audit Dec 11): short (32-bit) session codes cannot be enumerated per IP. */
for (const v of ["POSTGRES_PRISMA_URL", "POSTGRES_URL", "DATABASE_URL", "POSTGRES_URL_NON_POOLING", "BLOB_READ_WRITE_TOKEN"]) {
  delete process.env[v];
}
let NextRequest: typeof NextRequestT;
let route: { GET: (r: NextRequestT) => Promise<Response> };
before(async () => {
  NextRequest = (await import("next/server")).NextRequest;
  route = await import("../app/api/teacher/session/route");
});

test("short vs full session refs", () => {
  assert.equal(isShortSessionRef("3F2B8A4E"), true);
  assert.equal(isShortSessionRef("3f2b8a4e-1c2d-4e5f-8a9b-0c1d2e3f4a5b"), false);
});

test("teacher/session: the IP is limited after SESSION_LOOKUP_PER_IP short-code lookups (429 + Retry-After)", async () => {
  const get = () =>
    route.GET(
      new NextRequest("http://localhost/api/teacher/session?code=ABCDEF12", {
        headers: { "x-real-ip": "198.51.100.200" },
      }),
    );
  let last = 0;
  for (let i = 0; i <= SESSION_LOOKUP_PER_IP; i++) {
    const res = await get();
    last = res.status;
    if (i < SESSION_LOOKUP_PER_IP) assert.equal(res.status, 404, `request ${i}`);
  }
  assert.equal(last, 429);
  // another IP is unaffected
  const other = await route.GET(
    new NextRequest("http://localhost/api/teacher/session?code=ABCDEF12", { headers: { "x-real-ip": "198.51.100.201" } }),
  );
  assert.equal(other.status, 404);
});
