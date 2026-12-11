import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

/** B-1: the demo banner must not appear on pages when demo mode is not active. */
test("B-1: layout renders the gated banner, not an unconditional DemoBanner", () => {
  const layout = readFileSync("src/app/layout.tsx", "utf8");
  assert.doesNotMatch(layout, /<DemoBanner\s*\/>/);
  assert.match(layout, /<DemoBannerGate\s*\/>/);
});

test("B-1: the gate shows the banner only when demo mode is active, and not twice", () => {
  const gate = readFileSync("src/components/DemoBannerGate.tsx", "utf8");
  assert.match(gate, /if \(!active \|\|/);
  assert.match(gate, /sessionStorage\.getItem\("demoMode"\) === "1"/);
  assert.match(gate, /get\("demo"\) === "1"/);
  for (const p of ["/", "/test", "/results"]) assert.ok(gate.includes('"' + p + '"'));
});
