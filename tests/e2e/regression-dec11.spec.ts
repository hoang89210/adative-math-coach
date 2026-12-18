import { expect, test, type APIRequestContext } from "@playwright/test";

/**
 * Regression guard for the 11/12 audit batch (PR #12). These checks run with
 * the default E2E settings — no real OpenAI key and no DB writes — so they are
 * safe against a PR preview in CI.
 *
 * Covers: no fabricated questions when the LLM cannot be used, no answer leak,
 * demo banner gating (B-1/B-1r), the B-2 exit-demo reset, and the /test and
 * /results pages not hanging when opened directly.
 */

async function fallbackEnabled(request: APIRequestContext): Promise<boolean> {
  const res = await request.get("/api/config");
  if (!res.ok()) return false;
  const cfg = (await res.json()) as { serverKeyFallbackEnabled?: boolean };
  return Boolean(cfg.serverKeyFallbackEnabled);
}

test.describe("11/12 regression guards", () => {
  test("R1: no key returns a clean error with no fabricated question or answer field", async ({
    page,
    request,
  }) => {
    test.skip(
      await fallbackEnabled(request),
      "Target enables the server key fallback, so 401 is not expected",
    );

    const res = await request.post("/api/diagnostic/generate", {
      data: { grade: "4", jurisdiction: "Multi-State" },
    });
    expect(res.status()).toBe(401);

    const body = (await res.json()) as Record<string, unknown>;
    expect(body.code).toBe("OPENAI_KEY_REQUIRED");
    expect(body).not.toHaveProperty("questions");
    expect(body).not.toHaveProperty("answerKey");
    const raw = JSON.stringify(body).toLowerCase();
    expect(raw).not.toContain("correct_answer");
    expect(raw).not.toContain("explanation");
    expect(raw).not.toContain("placeholder");

    // UI: the same failure shows a red error, not a fabricated quiz.
    await page.goto("/");
    await page.evaluate(() => {
      localStorage.removeItem("amc_openai_api_key");
      localStorage.removeItem("amc_use_server_test_key");
    });
    await page.reload();
    page.once("dialog", (dialog) => dialog.accept());
    await page.getByRole("button", { name: /Start Grade 4 diagnostic/ }).click();
    // With no key the UI refuses up front instead of inventing a quiz.
    const noKeyAlert = page
      .getByRole("alert")
      .filter({ hasText: /will not invent questions/i });
    await expect(noKeyAlert).toBeVisible();
    await expect(page).not.toHaveURL(/\/test/);
  });

  test("R2: demo banner is shown only while demo mode is active", async ({ page }) => {
    await page.goto("/progress");
    await expect(page.getByTestId("demo-banner")).toHaveCount(0);

    await page.evaluate(() => sessionStorage.setItem("demoMode", "1"));
    await page.goto("/progress");
    await expect(page.getByTestId("demo-banner")).toBeVisible();

    await page.evaluate(() => sessionStorage.removeItem("demoMode"));
    await page.goto("/progress");
    await expect(page.getByTestId("demo-banner")).toHaveCount(0);
  });

  test("R3: leaving demo clears demo payloads so real work starts clean", async ({
    page,
    request,
  }) => {
    test.skip(
      await fallbackEnabled(request),
      "Target enables the server key fallback, so a real generate would not 401",
    );

    await page.goto("/");
    await page.evaluate(() => {
      sessionStorage.setItem("demoMode", "1");
      sessionStorage.setItem(
        "diagnosticTest",
        JSON.stringify({
          demo: true,
          grade: "4",
          questions: [{ id: "demo-q1", question: "Demo question", type: "short_answer" }],
        }),
      );
      sessionStorage.setItem(
        "resultsPayload",
        JSON.stringify({ demo: true, grade: "4", score: 1, total: 1, percent: 100 }),
      );
    });

    // Landing on / without ?demo=1 calls exitDemo() (B-2).
    await page.goto("/");
    const state = await page.evaluate(() => ({
      flag: sessionStorage.getItem("demoMode"),
      test: sessionStorage.getItem("diagnosticTest"),
      results: sessionStorage.getItem("resultsPayload"),
    }));
    expect(state.flag).toBeNull();
    expect(state.test).toBeNull();
    expect(state.results).toBeNull();

    // A real generate now fails cleanly instead of replaying demo data.
    const res = await request.post("/api/diagnostic/generate", {
      data: { grade: "4", jurisdiction: "Multi-State" },
    });
    expect(res.status()).toBe(401);
    expect(((await res.json()) as { code?: string }).code).toBe("OPENAI_KEY_REQUIRED");
  });

  test("R4: opening /test and /results directly does not hang", async ({ page }) => {
    await page.goto("/test");
    await expect(page).not.toHaveURL(/\/test/, { timeout: 15_000 });
    await expect(
      page.getByRole("heading", { name: "Student · start diagnostic (K–12)" }),
    ).toBeVisible();

    await page.goto("/results");
    await expect(page).not.toHaveURL(/\/results/, { timeout: 15_000 });
    await expect(
      page.getByRole("heading", { name: "Student · start diagnostic (K–12)" }),
    ).toBeVisible();
  });
});
