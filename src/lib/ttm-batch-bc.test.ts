import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { NextRequest } from "next/server";
import { POST as estimatePost } from "@/app/api/time/estimate/route";
import { GET as retentionGet } from "@/app/api/cron/time-retention/route";
import { issueLearnerToken, resetLearnerTokenKeyForTests } from "./learner-token.ts";
import { prior, updateBeta } from "./lc-mastery.ts";
import {
  estimateRemaining,
  gradeBandFor,
  loadCcssClusters,
  lookupCcssCluster,
  paceMinutesFromRows,
} from "./ttm.ts";
import {
  RETENTION_MONTHS,
  aggregatePopulationFromSamples,
  cutoffDateForMonths,
} from "./time-retention.ts";

describe("Item 7: TTM Batch B + C (TD3, TD4, TD6, full-grade, real pace, teacher pace)", () => {
  it("TD3: data/ccss-clusters.json loads and resolves CCSS clusters", () => {
    const clusters = loadCcssClusters();
    assert.ok(Object.keys(clusters).length >= 50, "expected populated CCSS cluster table");
    const c8 = lookupCcssCluster("8.EE.B.5");
    assert.ok(c8);
    assert.equal(c8.code, "8.EE.B");
    assert.equal(c8.grade, "8");
    assert.equal(c8.domain, "EE");
    assert.ok(c8.lcCount > 0);
  });

  it("TD4: estimateRemaining labels low/prior confidence with 'ước tính sơ bộ' and omits it for good confidence", () => {
    const low = estimateRemaining({
      grade: "4",
      lcs: [{ id: "a", posterior: prior() }],
      seed: "td4-low",
    });
    assert.equal(low.confidence, "prior");
    assert.match(low.label, /ước tính sơ bộ/);

    const ev = updateBeta(prior(), true);
    const good = estimateRemaining({
      grade: "4",
      lcs: [
        { id: "a", posterior: ev },
        { id: "b", posterior: ev },
        { id: "c", posterior: ev },
      ],
      paceMinutes: 2.5,
      seed: "td4-good",
    });
    assert.equal(good.confidence, "good");
    assert.doesNotMatch(good.label, /ước tính sơ bộ/);
  });

  it("paceMinutesFromRows converts ln(seconds) to clamped minutes/item and requires >= 3 samples", () => {
    assert.equal(paceMinutesFromRows([{ lcId: "lc1", n: 2, meanLn: Math.log(120) }]), null);
    const mins = paceMinutesFromRows([{ lcId: "lc1", n: 5, meanLn: Math.log(180) }]);
    assert.ok(mins !== null && Math.abs(mins - 3) < 1e-6);
    const targeted = paceMinutesFromRows(
      [
        { lcId: "lc1", n: 4, meanLn: Math.log(120) },
        { lcId: "lc2", n: 10, meanLn: Math.log(300) },
      ],
      ["lc1"],
    );
    assert.ok(targeted !== null && Math.abs(targeted - 2) < 1e-6);
    assert.equal(paceMinutesFromRows([{ lcId: "lc1", n: 4, meanLn: Math.log(5) }]), 0.5);
    assert.equal(paceMinutesFromRows([{ lcId: "lc1", n: 4, meanLn: Math.log(3600) }]), 15);
  });

  it("no hardcoded grade: '8' on /progress and /api/time/estimate computes full grade without 40-component cap", async () => {
    const progressSrc = readFileSync("src/app/progress/page.tsx", "utf8");
    assert.doesNotMatch(progressSrc, /grade:\s*"8"/);

    const prevTtm = process.env.TTM;
    const prevSecret = process.env.AMC_LEARNER_TOKEN_SECRET;
    process.env.TTM = "on";
    process.env.AMC_LEARNER_TOKEN_SECRET = "test-ttm-secret-0123456789abcdef";
    resetLearnerTokenKeyForTests();
    try {
      const learnerId = "44444444-4444-4444-8444-444444444444";
      const learnerToken = issueLearnerToken(learnerId);
      const req = new NextRequest("http://localhost/api/time/estimate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ learnerId, learnerToken, grade: "4" }),
      });
      const res = await estimatePost(req);
      assert.equal(res.status, 200);
      const json = (await res.json()) as { lcCount: number; grade: string; estimate: { label: string } };
      assert.equal(json.grade, "4");
      assert.ok(json.lcCount > 40, "expected full grade (>40 LCs), got " + json.lcCount);
      assert.match(json.estimate.label, /ước tính sơ bộ/);
    } finally {
      if (prevTtm === undefined) delete process.env.TTM;
      else process.env.TTM = prevTtm;
      if (prevSecret === undefined) delete process.env.AMC_LEARNER_TOKEN_SECRET;
      else process.env.AMC_LEARNER_TOKEN_SECRET = prevSecret;
      resetLearnerTokenKeyForTests();
    }
  });

  it("teacher classroom pace action uses real mastery via paceRowsForTeacher", () => {
    const routeSrc = readFileSync("src/app/api/classroom/route.ts", "utf8");
    assert.match(routeSrc, /paceRowsForTeacher/);
    assert.doesNotMatch(routeSrc, /Array\.from\(\{ length: Math\.max\(1, student\.gapCount\)/);
    assert.equal(gradeBandFor("K"), "K-2");
    assert.equal(gradeBandFor("4"), "3-5");
    assert.equal(gradeBandFor("8"), "6-8");
    assert.equal(gradeBandFor("10"), "9-12");
  });

  it("TD6: 13-month retention cutoff, population aggregation, and CRON_SECRET auth", async () => {
    assert.equal(RETENTION_MONTHS, 13);
    const cutoff = cutoffDateForMonths(13, new Date("2026-12-18T00:00:00.000Z"));
    assert.equal(cutoff.toISOString().slice(0, 10), "2025-11-18");

    const stats = aggregatePopulationFromSamples([
      { lcId: null, surface: "practice", activeMs: 30_000 },
      { lcId: null, surface: "practice", activeMs: 60_000 },
      { lcId: null, surface: "practice", activeMs: 90_000 },
      { lcId: null, surface: "practice", activeMs: 500 },
    ]);
    assert.equal(stats.length, 1);
    assert.equal(stats[0].n, 3);
    assert.equal(stats[0].medianSec, 60);

    const prevCron = process.env.CRON_SECRET;
    delete process.env.CRON_SECRET;
    try {
      const noSecretRes = await retentionGet(new NextRequest("http://localhost/api/cron/time-retention?dryRun=1"));
      assert.equal(noSecretRes.status, 503);

      process.env.CRON_SECRET = "cron-secret-test-999";
      const badAuthRes = await retentionGet(
        new NextRequest("http://localhost/api/cron/time-retention?dryRun=1", {
          headers: { authorization: "Bearer wrong" },
        }),
      );
      assert.equal(badAuthRes.status, 401);

      const okRes = await retentionGet(
        new NextRequest("http://localhost/api/cron/time-retention?dryRun=1", {
          headers: { authorization: "Bearer cron-secret-test-999" },
        }),
      );
      assert.equal(okRes.status, 200);
      const body = (await okRes.json()) as { dryRun: boolean; retentionMonths: number };
      assert.equal(body.dryRun, true);
      assert.equal(body.retentionMonths, 13);
    } finally {
      if (prevCron === undefined) delete process.env.CRON_SECRET;
      else process.env.CRON_SECRET = prevCron;
    }
  });
});
