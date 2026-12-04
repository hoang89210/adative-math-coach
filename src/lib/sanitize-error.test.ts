import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { sanitizeDbError } from "./sanitize-error.ts";

describe("sanitizeDbError", () => {
  it("keeps a generic pg code and message", () => {
    const err = Object.assign(new Error("password authentication failed for user \"postgres\""), {
      code: "28P01",
    });
    const out = sanitizeDbError(err);
    assert.equal(out, '28P01: password authentication failed for user "postgres"');
  });

  it("strips postgres URIs including user:password", () => {
    const err = new Error(
      "connect failed postgres://coach:s3cret-pass@db.example.com:6543/postgres?sslmode=require",
    );
    const out = sanitizeDbError(err);
    assert.doesNotMatch(out, /s3cret-pass/);
    assert.doesNotMatch(out, /postgres:\/\//);
    assert.doesNotMatch(out, /db\.example\.com/);
    assert.match(out, /\[redacted\]/);
  });

  it("strips password= assignments and DSN fragments", () => {
    const err = new Error("Pool error password=supersecret DATABASE_URL=postgres://u:p@h/db");
    const out = sanitizeDbError(err);
    assert.doesNotMatch(out, /supersecret/);
    assert.doesNotMatch(out, /postgres:\/\//);
    assert.doesNotMatch(out, /u:p@h/);
  });

  it("strips user:pass@host without a scheme", () => {
    const err = new Error("timeout talking to admin:hunter2@10.0.0.5:5432");
    const out = sanitizeDbError(err);
    assert.doesNotMatch(out, /hunter2/);
    assert.match(out, /\[redacted\]/);
  });

  it("strips API tokens and sk- keys", () => {
    const err = new Error("upstream token=tok_live_abc sk-proj-1234567890abcdef");
    const out = sanitizeDbError(err);
    assert.doesNotMatch(out, /tok_live_abc/);
    assert.doesNotMatch(out, /sk-proj-1234567890abcdef/);
  });

  it("truncates long messages", () => {
    const err = new Error("pool trouble " + "x".repeat(400));
    const out = sanitizeDbError(err);
    assert.ok(out.length <= 200);
    assert.match(out, /…$/);
  });

  it("falls back when the message is empty", () => {
    assert.equal(sanitizeDbError({}), "database check failed");
  });

  it("redacts masked sk- key fragments in messages used for API 500s", () => {
    const err = new Error("LLM API error 401: Incorrect API key provided: sk-TESTL****...A111");
    const out = sanitizeDbError(err);
    assert.doesNotMatch(out, /TESTL/);
    assert.doesNotMatch(out, /A111/);
    assert.match(out, /\[redacted\]/);
  });
});

describe("sanitizeDbError: connection details (QA BUG-4)", () => {
  const connErr = (code: string, msg: string) => Object.assign(new Error(msg), { code });

  it("connect ECONNREFUSED host:port -> no host, no port", () => {
    const out = sanitizeDbError(connErr("ECONNREFUSED", "connect ECONNREFUSED 127.0.0.1:1"));
    assert.equal(out, "database unreachable");
    assert.doesNotMatch(out, /127\.0\.0\.1|:1\b|ECONNREFUSED/);
  });

  it("ENOTFOUND / ETIMEDOUT / EHOSTUNREACH with hostnames and IPs", () => {
    for (const [code, msg] of [
      ["ENOTFOUND", "getaddrinfo ENOTFOUND db.abcdefgh.supabase.co"],
      ["ETIMEDOUT", "connect ETIMEDOUT 52.1.2.3:6543"],
      ["EHOSTUNREACH", "connect EHOSTUNREACH 10.0.0.9:5432"],
      ["ECONNRESET", "read ECONNRESET"],
      ["EAI_AGAIN", "getaddrinfo EAI_AGAIN aws-0-ap-southeast-1.pooler.supabase.com"],
    ] as const) {
      const out = sanitizeDbError(connErr(code, msg));
      assert.equal(out, "database unreachable", msg);
    }
  });

  it("errors without a code but with a connect message are also generic", () => {
    assert.equal(
      sanitizeDbError(new Error("connect ECONNREFUSED ::1:5432")),
      "database unreachable",
    );
  });

  it("strips leftover hosts, IPs, IPv6 and host:port from other messages", () => {
    for (const msg of [
      "timeout expired contacting db.abcdefgh.supabase.co:6543",
      "server at 10.20.30.40:5432 closed the connection",
      "could not reach localhost:5432",
      "no route to [2001:db8::1]:5432",
      "pooler aws-0-eu-west-1.pooler.supabase.com refused",
    ]) {
      const out = sanitizeDbError(new Error(msg));
      assert.doesNotMatch(out, /supabase|10\.20\.30\.40|localhost|2001:db8|:5432|:6543/, msg);
      assert.match(out, /\[redacted\]/, msg);
    }
  });

  it("keeps useful non-network pg errors readable", () => {
    const out = sanitizeDbError(
      Object.assign(new Error('relation "amc_llm_cache" does not exist'), { code: "42P01" }),
    );
    assert.equal(out, '42P01: relation "amc_llm_cache" does not exist');
  });

  it("a real refused pg connection (what /api/health reports as dbError) leaks nothing", async () => {
    const { Client } = await import("pg");
    const c = new Client({ connectionString: "postgres://u:p@127.0.0.1:1/none?sslmode=disable" });
    let caught: unknown;
    try {
      await c.connect();
    } catch (e) {
      caught = e;
    }
    assert.ok(caught, "connection must fail");
    const out = sanitizeDbError(caught);
    assert.doesNotMatch(out, /127\.0\.0\.1|:1\b|ECONNREFUSED|postgres:\/\//);
    assert.equal(out, "database unreachable");
  });
});
