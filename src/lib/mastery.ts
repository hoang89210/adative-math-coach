import type {
  PracticeQuestion,
  Roadmap,
  StudySheet,
} from "./types/quiz";
import type {
  CfuCheck,
  DifferentiationPackage,
  TeacherLesson,
  TeacherPrepState,
} from "./types/skills";
import type { MasteryRecord } from "./mastery-types";
import { createHash } from "crypto";
import {
  storeClaimQuizSubmission,
  storeLoad,
  storePatchArtifact,
  storeReleaseQuizSubmission,
  storeResolveSessionId,
  storeSave,
  storeSetRoadmap,
} from "./session-store";

export type { MasteryRecord };

export async function saveMastery(record: MasteryRecord) {
  return storeSave(record);
}

export async function loadMastery(id: string): Promise<MasteryRecord | null> {
  return storeLoad(id);
}

export async function updateMasteryRoadmap(id: string, roadmap: Roadmap) {
  return storeSetRoadmap(id, roadmap);
}

export async function cacheStudySheet(
  sessionId: string,
  componentId: string,
  sheet: StudySheet,
) {
  return storePatchArtifact(sessionId, "studySheets", componentId, sheet);
}

export async function getCachedStudySheet(
  sessionId: string,
  componentId: string,
) {
  return (
    (await loadMastery(sessionId))?.artifacts?.studySheets?.[componentId] ??
    null
  );
}

export async function cacheCfu(
  sessionId: string,
  componentId: string,
  cfu: CfuCheck,
) {
  return storePatchArtifact(sessionId, "cfus", componentId, cfu);
}

export async function getCachedCfu(sessionId: string, componentId: string) {
  return (await loadMastery(sessionId))?.artifacts?.cfus?.[componentId] ?? null;
}

export async function cacheDifferentiation(
  sessionId: string,
  componentId: string,
  pack: DifferentiationPackage,
) {
  return storePatchArtifact(sessionId, "differentiations", componentId, pack);
}

export async function getCachedDifferentiation(
  sessionId: string,
  componentId: string,
) {
  return (
    (await loadMastery(sessionId))?.artifacts?.differentiations?.[
      componentId
    ] ?? null
  );
}

export async function getCachedQuiz(sessionId: string, componentId: string) {
  return (
    (await loadMastery(sessionId))?.artifacts?.quizzes?.[componentId] ?? null
  );
}

export async function cacheQuiz(
  sessionId: string,
  componentId: string,
  payload: { description: string; questions: PracticeQuestion[] },
) {
  return storePatchArtifact(sessionId, "quizzes", componentId, payload);
}

/** Fingerprint of a quiz's content: a regenerated quiz gets a new one. */
export function quizFingerprint(questions: PracticeQuestion[]): string {
  return createHash("sha256")
    .update(JSON.stringify(questions.map((q) => [q.id, q.question, q.correct_answer])))
    .digest("hex")
    .slice(0, 16);
}

function quizSubmissionKey(componentId: string, questions: PracticeQuestion[]) {
  return `${componentId}:${quizFingerprint(questions)}`;
}

/** True when this skill already has a counted submission in the session. */
export function componentAlreadyRecorded(
  submissions: Record<string, { at: string }> | undefined,
  componentId: string,
): boolean {
  const prefix = `${componentId}:`;
  return Object.keys(submissions ?? {}).some((key) => key.startsWith(prefix));
}

/**
 * True for exactly one submission of this quiz (the first). The answer key is
 * revealed after it, so later submissions are graded but never recorded.
 */
export async function claimQuizSubmission(
  sessionId: string,
  componentId: string,
  questions: PracticeQuestion[],
): Promise<boolean> {
  return storeClaimQuizSubmission(sessionId, quizSubmissionKey(componentId, questions));
}

export async function releaseQuizSubmission(
  sessionId: string,
  componentId: string,
  questions: PracticeQuestion[],
): Promise<void> {
  return storeReleaseQuizSubmission(sessionId, quizSubmissionKey(componentId, questions));
}

export async function cacheTeacherLesson(
  sessionId: string,
  componentId: string,
  lesson: TeacherLesson,
) {
  return storePatchArtifact(sessionId, "teacherLessons", componentId, lesson);
}

export async function getCachedTeacherLesson(
  sessionId: string,
  componentId: string,
) {
  return (
    (await loadMastery(sessionId))?.artifacts?.teacherLessons?.[componentId] ??
    null
  );
}

export async function cacheTeacherPrep(
  sessionId: string,
  componentId: string,
  prep: TeacherPrepState,
) {
  return storePatchArtifact(sessionId, "teacherPrep", componentId, prep);
}

export async function getCachedTeacherPrep(
  sessionId: string,
  componentId: string,
) {
  return (
    (await loadMastery(sessionId))?.artifacts?.teacherPrep?.[componentId] ??
    null
  );
}

export async function resolveSessionId(input: string): Promise<string | null> {
  return storeResolveSessionId(input);
}

export { isValidSessionRef, sessionShortCode } from "./mastery-codes";
