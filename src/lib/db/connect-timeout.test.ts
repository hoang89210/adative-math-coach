import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import {
  DEFAULT_DB_CONNECT_TIMEOUT_MS,
  DEFAULT_DB_QUERY_TIMEOUT_MS,
  getDbConnectTimeoutMs,
  getDbQueryTimeoutMs,
} from "./client";

describe("P13-B1 DB connect timeout", () => {
  const prev = process.env.DB_CONNECT_TIMEOUT_MS;
  afterEach(() => {
    if (prev === undefined) delete process.env.DB_CONNECT_TIMEOUT_MS;
    else process.env.DB_CONNECT_TIMEOUT_MS = prev;
  });

  it("defaults the connect timeout to 8000 ms (cross-region cold connect)", () => {
    delete process.env.DB_CONNECT_TIMEOUT_MS;
    assert.equal(DEFAULT_DB_CONNECT_TIMEOUT_MS, 8_000);
    assert.equal(getDbConnectTimeoutMs(), 8_000);
  });

  it("still honours an explicit DB_CONNECT_TIMEOUT_MS override", () => {
    process.env.DB_CONNECT_TIMEOUT_MS = "500";
    assert.equal(getDbConnectTimeoutMs(), 500);
  });

  it("defaults the query timeout to 8000 ms (P17-B4 cold first query)", () => {
    assert.equal(DEFAULT_DB_QUERY_TIMEOUT_MS, 8_000);
    assert.equal(typeof getDbQueryTimeoutMs(), "number");
  });
});
