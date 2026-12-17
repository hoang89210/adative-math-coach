import { expect, test } from "@playwright/test";

/**
 * Bug (phase C): grading succeeded but /api/roadmap failed; pressing Submit
 * again graded the diagnostic a SECOND time (duplicate session + duplicate
 * mastery evidence). After a successful grade, a retry must only retry the
 * roadmap. Fully mocked: no DB, no OpenAI, nothing is written.
 */
const TEST = {
  grade: "4",
  answerKey: "k1.fake.fake.fake",
  components: [{ id: "lc-1", description: "Add fractions" }],
  questions: [
    { id: "q1", question: "1/2 + 1/4 = ?", type: "short_answer", target_component_id: "lc-1" },
    { id: "q2", question: "3 + 4 = ?", type: "short_answer", target_component_id: "lc-1" },
  ],
};

const GRADED = {
  sessionId: "30000000-0000-4000-8000-000000000001",
  result: {
    grade: "4",
    score: 2,
    total: 2,
    percent: 100,
    byComponent: [],
    weakComponents: [],
    strongComponents: [],
  },
  coverage: null,
  learnerLinked: false,
};

test("a roadmap failure after grading retries only the roadmap, never grades twice", async ({ page }) => {
  let gradeCalls = 0;
  let roadmapCalls = 0;

  await page.route("**/api/diagnostic/grade", async (route) => {
    gradeCalls += 1;
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(GRADED) });
  });
  await page.route("**/api/roadmap", async (route) => {
    roadmapCalls += 1;
    if (roadmapCalls === 1) {
      await route.fulfill({
        status: 502,
        contentType: "application/json",
        body: JSON.stringify({ error: "Roadmap model failed, please retry." }),
      });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ roadmap: { summary: "ok", priorities: [] } }),
    });
  });
  await page.route("**/api/time/log", (route) => route.fulfill({ status: 204 }));

  await page.addInitScript((t) => sessionStorage.setItem("diagnosticTest", JSON.stringify(t)), TEST);
  await page.goto("/test");

  await page.getByPlaceholder("Type your answer").fill("3/4");
  await page.getByRole("button", { name: "Next" }).click();
  await page.getByPlaceholder("Type your answer").fill("7");
  await page.getByRole("button", { name: "Submit" }).click();

  await expect(page.getByText("Roadmap model failed, please retry.")).toBeVisible();
  expect(gradeCalls).toBe(1);
  // graded answers are locked and the learner is told only the roadmap is retried
  await expect(page.getByTestId("graded-retry-note")).toBeVisible();
  await expect(page.getByPlaceholder("Type your answer")).toBeDisabled();
  await expect(page.getByRole("button", { name: "Back" })).toBeDisabled();

  // retry
  await page.getByRole("button", { name: /Submit|Retry/ }).click();
  await page.waitForURL("**/results");

  expect(roadmapCalls).toBe(2);
  expect(gradeCalls).toBe(1);
});
