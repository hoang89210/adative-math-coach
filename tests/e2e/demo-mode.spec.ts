import { expect, test } from "@playwright/test";

/**
 * Demo Mode: /?demo=1 runs the whole student flow from public/demo/*.json.
 * Runs against the default local server (no OpenAI key, no DB). Asserts that
 * no generate / grade / write route is ever requested from the server.
 */
test.describe("Demo Mode (no key, nothing saved)", () => {
  test("/?demo=1: banner, full diagnostic, results with mastery map", async ({
    page,
  }) => {
    const apiRequests: string[] = [];
    page.on("request", (req) => {
      const u = new URL(req.url());
      if (u.pathname.startsWith("/api/")) {
        apiRequests.push(`${req.method()} ${u.pathname}`);
      }
    });

    await page.goto("/?demo=1");
    const banner = page.getByTestId("demo-banner");
    await expect(banner).toBeVisible();
    await expect(banner).toContainText(
      "Demo Mode — sample data, nothing is saved",
    );
    // no key panel in demo
    await expect(
      page.getByRole("heading", { name: "Your OpenAI API key (optional)" }),
    ).toHaveCount(0);

    await page.getByRole("button", { name: /Start Grade 4 diagnostic/ }).click();
    await page.waitForURL("**/test");
    await expect(banner).toBeVisible();

    // answer every question with its first option, then submit
    for (let i = 0; i < 20; i++) {
      // option buttons are "A) ..." / "B) ..."
      await page.getByRole("button", { name: /^A\)/ }).click();
      const btn = page.getByRole("button", { name: /^(Next|Submit)$/ });
      const label = (await btn.textContent())?.trim();
      await btn.click();
      if (label === "Submit") break;
    }
    await page.waitForURL("**/results");
    await expect(page.getByTestId("demo-banner")).toBeVisible();
    await expect(page.getByTestId("lc-mastery")).toBeVisible();
    await expect(
      page.getByRole("heading", { name: /You scored \d+\/\d+/ }),
    ).toBeVisible();
    // teacher/progress links that need a saved session are hidden in demo
    await expect(page.getByRole("link", { name: "Teacher view" })).toHaveCount(0);

    // nothing but the read-only config/standards GETs ever reached the server
    const bad = apiRequests.filter(
      (r) =>
        !/^GET \/api\/(standards\/(list|categories|jurisdictions)|config)$/.test(r),
    );
    expect(bad).toEqual([]);
  });

  test("Exit demo removes the banner and restores the key panel", async ({
    page,
  }) => {
    await page.goto("/?demo=1");
    await expect(page.getByTestId("demo-banner")).toBeVisible();
    await page.getByRole("button", { name: "Exit demo" }).click();
    await expect(page.getByTestId("demo-banner")).toHaveCount(0);
    await expect(
      page.getByRole("heading", { name: "Your OpenAI API key (optional)" }),
    ).toBeVisible();
  });

  test("home without ?demo shows a Try Demo button", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByTestId("demo-banner")).toHaveCount(0);
    await page.getByTestId("try-demo").click();
    await expect(page.getByTestId("demo-banner")).toBeVisible();
  });
});
