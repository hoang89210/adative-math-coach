export type QuestionType = "multiple_choice" | "short_answer";

export type DiagnosticQuestion = {
  id: string;
  question: string;
  type: QuestionType;
  options?: string[];
  correct_answer: string;
  target_component_id: string;
  /**
   * Optional: all learning components the item assesses. When present the
   * LC mastery update splits one unit of evidence 1/k across them.
   */
  target_component_ids?: string[];
  explanation: string;
};

/**
 * Question as the browser sees it. Real (LLM) diagnostics carry NO answer:
 * the key lives in the encrypted `answerKey` token (audit C3). Only the
 * client-side Demo Mode sample sets include correct_answer / explanation.
 */
export type PublicDiagnosticQuestion = Omit<
  DiagnosticQuestion,
  "correct_answer" | "explanation"
> &
  Partial<Pick<DiagnosticQuestion, "correct_answer" | "explanation">>;

/** Demo Mode sample sets are answered in the browser, so they carry the key. */
export type DemoDiagnosticTest = Omit<DiagnosticTest, "questions"> & {
  questions: DiagnosticQuestion[];
};

export type DiagnosticTest = {
  grade: string;
  questions: PublicDiagnosticQuestion[];
  /** Encrypted server answer key; send it back unchanged to /api/diagnostic/grade. */
  answerKey?: string;
  components: Array<{ id: string; description: string }>;
};

export type AnswerSubmission = {
  questionId: string;
  answer: string;
};

export type ComponentResult = {
  componentId: string;
  description: string;
  correct: number;
  total: number;
  mastered: boolean;
};

export type SkillMisconception = {
  componentId: string;
  skill: string;
  hints: Array<{ id: string; description: string }>;
};

export type GradeResult = {
  grade: string;
  score: number;
  total: number;
  percent: number;
  byComponent: ComponentResult[];
  weakComponents: ComponentResult[];
  strongComponents: ComponentResult[];
  /** Catalog jurisdiction used for this check, when the client sent one. */
  jurisdiction?: string;
  /** Known misunderstandings on weak skills (from the misconception index). */
  misconceptions?: SkillMisconception[];
};

/** @deprecated kept for old sessions */
export type RoadmapStep = {
  step: number;
  componentId: string;
  title: string;
  description: string;
  focus: string;
};

export type CoachPriority = {
  order: number;
  componentId: string;
  skill: string;
  whyNow: string;
  masteryLooksLike: string;
  studyMoves: string[];
  dependsOn: string[];
  priority: "high" | "medium" | "later";
  standardCodes: string[];
};

export type FoundationStep = {
  /** review: "Ôn nền tảng: X trước khi tiếp Y"; diagnose: quick checks first */
  kind?: "review" | "diagnose";
  suggestion: string;
  rootStandardId: string | null;
  rootLabel: string | null;
  /** diagnose: direct prerequisites without data */
  checkLabels?: string[];
  targetStandardId: string;
  targetLabel: string;
  /** representative LC (root LC for review, first probe LC for diagnose) */
  rootLcId: string | null;
  depth: number;
  /** "real" = Learning Commons KG path; "heuristic" = same domain, lower grade */
  dataSource: "real" | "heuristic";
  rootState: "mastered" | "gap" | "learning" | "insufficient" | null;
  diagnostics: Array<{ lcId: string; skill: string; prompt: string }>;
};

export type Roadmap = {
  summary: string;
  /** Band-appropriate opener. UI may also derive this from grade. */
  coachIntro?: string;
  gradeBand?: string;
  /** Root-gap foundations to review first (computed from LC mastery) */
  foundations?: FoundationStep[];
  /** Coach-plan priorities (preferred) */
  priorities?: CoachPriority[];
  strengthsToKeep?: string[];
  nextCheckpoint?: string;
  /** Legacy field — optional for old sessions */
  steps?: RoadmapStep[];
};

export type PracticeQuestion = {
  /** Question bank UUID when served from amc_question_bank. Server-only. */
  bankId?: string;
  id: string;
  question: string;
  type: QuestionType;
  options?: string[];
  correct_answer: string;
  target_component_id: string;
  explanation: string;
  /** Set when the item targets a known misconception (misconception-index). */
  misconception_id?: string;
  misconception_hint?: string;
};

/**
 * Practice question as the BROWSER sees it (M4): no answer key and no
 * explanation until the learner has answered; /api/practice/record reveals
 * them per answered question in its grading response.
 */
export type PublicPracticeQuestion = Omit<PracticeQuestion, "correct_answer" | "explanation" | "bankId"> & {
  correct_answer?: string;
  explanation?: string;
};

export type PracticeItemResult = {
  questionId: string;
  correct: boolean;
  correct_answer: string;
  explanation: string;
};

export type ScaffoldStep = {
  stepId: number;
  instruction: string;
  /** Shown only after delaySeconds. Must not be the expected answer. */
  hint: string;
  expected: string;
  delaySeconds: number;
  source: "model" | "fallback";
};

export type StudySheet = {
  title: string;
  skillSummary: string;
  keyIdea: string;
  workedExample: {
    problem: string;
    solution: string;
  };
  commonMistakes: string[];
  tryOnYourOwnTips: string[];
  encouragement: string;
  /** True when the sheet is a short bank fallback, not a full LLM sheet. */
  partial?: boolean;
  /** Optional support layer. The sheet still stands without these. */
  steps?: ScaffoldStep[];
  /** Opaque server-sealed answer keys for steps (M4). Present => step.expected is "" in the browser. */
  stepKey?: string;
};
