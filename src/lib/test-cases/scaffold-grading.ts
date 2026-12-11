/**
 * Regression cases for scaffold grading. A failing case is a product bug.
 * Do not weaken a case to make the suite pass.
 */
export type ScaffoldGradeCase = {
  id: string;
  title: string;
  problem: string;
  solution: string;
  given: string;
  mustAccept: boolean;
  /** A stray token that must not be the only accepted answer. */
  mustNotExpect?: string;
};

export const SCAFFOLD_GRADE_CASES: ScaffoldGradeCase[] = [
  {
    id: "solve-equation-not-a-given-number",
    title: "A given number in an equation is not the solution",
    problem: "Solve x + 5 = 11.",
    solution: "x = 6",
    given: "x = 6",
    mustAccept: true,
    mustNotExpect: "5",
  },
  {
    id: "factor-quadratic-exact",
    title: "A correct factorization is not marked wrong",
    problem: "Factor the expression x² + 5x + 6.",
    solution: "(x+2)(x+3)",
    given: "(x+2)(x+3)",
    mustAccept: true,
    mustNotExpect: "5",
  },
  {
    id: "factor-quadratic-swapped",
    title: "Factor order does not make a correct factorization wrong",
    problem: "Factor the expression x² + 5x + 6.",
    solution: "(x+2)(x+3)",
    given: "(x + 3)(x + 2)",
    mustAccept: true,
    mustNotExpect: "5",
  },
  {
    id: "factor-quadratic-first-number-is-not-the-answer",
    title: "The first number in the problem is not the factored form",
    problem: "Factor the expression x² + 5x + 6.",
    solution: "(x+2)(x+3)",
    given: "5",
    mustAccept: false,
    mustNotExpect: "5",
  },
];
