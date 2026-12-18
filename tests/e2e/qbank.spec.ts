import { expect, test } from "@playwright/test";

/**
 * Question Bank (Q1–Q5) & Time-to-Mastery (TTM) e2e release checks.
 * Safe against PR previews in CI: no real OpenAI key required and no DB writes.
 */

test.describe("Question Bank and TTM e2e checks", () => {
  test("QB-1: /api/config and /api/health expose qbankMode and ttm flags cleanly", async ({
    request,
  }) => {
    const cfgRes = await request.get("/api/config");
    expect(cfgRes.ok()).toBe(true);
    const cfg = (await cfgRes.json()) as { qbankMode?: string; ttm?: boolean };
    expect(["off", "fill", "on"]).toContain(cfg.qbankMode);
    expect(typeof cfg.ttm).toBe("boolean");

    const healthRes = await request.get("/api/health");
    expect(healthRes.ok()).toBe(true);
    const health = (await healthRes.json()) as Record<string, unknown>;
    expect(health.ok).toBe(true);
  });

  test("QB-2: report endpoint and /test report button respect QBANK_MODE flag", async ({
    page,
    request,
  }) => {
    const cfgRes = await request.get("/api/config");
    const cfg = (await cfgRes.json()) as { qbankMode?: string };

    const repRes = await request.post("/api/question/report", {
      data: { answerKey: "invalid", questionId: "q1", reason: "wrong_answer" },
    });

    if (cfg.qbankMode !== "on") {
      expect(repRes.status()).toBe(404);
      // In demo mode with QBANK_MODE off, the report button must never render on /test
      await page.goto("/?demo=1");
      await page.getByRole("button", { name: /try demo/i }).click();
      await page.waitForURL(/\/test/);
      await expect(page.getByTestId("report-question")).toHaveCount(0);
    } else {
      // With QBANK_MODE=on, an invalid answerKey must be rejected with 400 (never trusting client bank id)
      expect(repRes.status()).toBe(400);
      const badReason = await request.post("/api/question/report", {
        data: { answerKey: "invalid", questionId: "q1", reason: "not_a_reason" },
      });
      expect(badReason.status()).toBe(400);
    }
  });

  test("QB-3: /api/time/estimate respects TTM flag and requires signed-in learner token", async ({
    request,
  }) => {
    const cfgRes = await request.get("/api/config");
    const cfg = (await cfgRes.json()) as { ttm?: boolean };

    const res = await request.post("/api/time/estimate", {
      data: { learnerId: "11111111-1111-4111-8111-111111111111", grade: "4" },
    });
    if (!cfg.ttm) {
      expect(res.status()).toBe(404);
    } else {
      expect(res.status()).toBe(401);
    }
  });
});
