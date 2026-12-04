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
import {
  storeLoad,
  storePatchArtifact,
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
