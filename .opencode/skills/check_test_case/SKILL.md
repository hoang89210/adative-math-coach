---
name: Check test case
description: Use when the user says "/check_test_case" or asks to run the regression test-case library.
---

# Check test case

Run the saved regression library. Do not weaken, delete, or rewrite a case to make it pass.

1. Read `src/lib/test-cases/scaffold-grading.ts`.
2. Run `npx tsx --test src/lib/scaffold-regression.test.ts src/lib/scaffolding.test.ts`.
3. Report each case id as pass or fail. Quote the assertion if one fails.
4. A failure means the code is wrong. Fix the grader, then run the same command again.
5. Do not treat a failed case as expected. The factoring case must accept `(x+2)(x+3)` and `(x+3)(x+2)`, and must not accept `5` as the factored form of `x² + 5x + 6`. A model step whose expected answer is only a number copied from the problem must be discarded.
