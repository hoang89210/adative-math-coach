import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";

/** N14: committed .opencode/ and services/deeptutor/ files carry no API key and no tunnel hostname. */
const files = execFileSync("git", ["ls-files", ".opencode", "services"], { encoding: "utf8" })
  .split("\n")
  .filter(Boolean);

test("N14: no key-like strings or concrete tunnel hostnames in committed tool files", () => {
  assert.ok(files.length > 0);
  for (const f of files) {
    const text = readFileSync(f, "utf8");
    assert.doesNotMatch(text, /sk-[A-Za-z0-9_-]{20,}/, f);
    assert.doesNotMatch(text, /[a-z0-9-]{3,}\.trycloudflare\.com/i, f);
    assert.doesNotMatch(text, /(api[_-]?key|token|secret)\s*[:=]\s*["'][A-Za-z0-9_-]{16,}["']/i, f);
  }
});

test("N14: no Excel key workbook is tracked by git, and .vercelignore excludes them", () => {
  const tracked = execFileSync("git", ["ls-files"], { encoding: "utf8" }).split("\n");
  assert.deepEqual(tracked.filter((f) => /\.xlsx$/i.test(f)), []);
  assert.match(readFileSync(".vercelignore", "utf8"), /\.xlsx/);
});
