import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { shouldLeaveDemo } from "./demo-flag";

/** B-1r: leaving a finished demo must clear the demo flag and reset the home page state. */
test("B-1r: home leaves demo unless the URL asks for it", () => {
  assert.equal(shouldLeaveDemo(""), true);
  assert.equal(shouldLeaveDemo("?x=1"), true);
  assert.equal(shouldLeaveDemo("?demo=0"), true);
  assert.equal(shouldLeaveDemo("?demo=1"), false);
});

test("B-1r: home page clears the demo flag when shown without ?demo=1 and resets loading on return", () => {
  const src = readFileSync("src/app/page.tsx", "utf8");
  const at = src.indexOf("shouldLeaveDemo(window.location.search)");
  assert.ok(at > 0);
  assert.match(src.slice(at, at + 200), /clearDemoFlag\(\)/);
  // loading is reset during render when the route changes back to "/"
  assert.match(src, /if \(seenPath !== pathname\)/);
  assert.match(src, /if \(pathname === "\/"\) setLoading\(false\)/);
  // demo state comes from the shared sessionStorage flag, not a stale useState
  assert.match(src, /useSyncExternalStore\(subscribeDemoFlag, readDemoFlag/);
  assert.doesNotMatch(src, /demoStarted/);
});

test("B-1r: 'Start another diagnostic' clears the demo flag after a demo", () => {
  const src = readFileSync("src/app/results/page.tsx", "utf8");
  const at = src.indexOf("← Start another diagnostic");
  const link = src.slice(Math.max(0, at - 300), at);
  assert.match(link, /if \(data\.demo\) clearDemoFlag\(\)/);
});
