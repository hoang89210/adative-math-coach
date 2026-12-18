import { randomBytes, randomUUID } from "crypto";
import { dbEnabled, dbQuery, isDbTimeoutError } from "@/lib/db/client";
import { getStandardIndex } from "@/lib/data/learning-components";
import { analyzeRootGaps } from "@/lib/data/prereq-graph";
import { loadLearnerById } from "@/lib/learners";
import { verifyLearnerToken } from "@/lib/learner-token";
import { isValidLearnerId, loadLcMastery } from "@/lib/lc-mastery-store";
import { classifyMastery } from "@/lib/lc-mastery";
import { selectLearningComponentsByGrade } from "@/lib/data/learning-components";
import { estimateRemaining, loadLearnerPaceMinutes, type Estimate } from "@/lib/ttm";
import { verifyClassroomSchema } from "@/lib/classroom-schema";
import { buildClassExport, tallySharedGaps, type SharedGap } from "@/lib/classroom-plan";

export type ClassAssignment = {
  id: string;
  skill: string;
  componentId: string;
  note: string | null;
  createdAt: string;
};

export type ClassRoster = {
  name: string;
  joinCode: string;
  gradeBand: string | null;
  jurisdiction: string | null;
  students: Array<{ publicCode: string; grade: string | null; gapCount: number }>;
  sharedGaps: SharedGap[];
  assignments: ClassAssignment[];
  focusLesson: string | null;
  focusSkill: string | null;
};

type ClassRow = {
  id: string;
  join_code: string;
  teacher_code: string;
  name: string;
  grade_band: string | null;
  jurisdiction: string | null;
  focus_component_id: string | null;
  focus_skill: string | null;
  focus_lesson: string | null;
};

const MAX_STUDENTS = 40;

type MemoryClass = ClassRow & { created_at: string };
type MemoryMember = { class_id: string; learner_id: string; public_code: string };
type MemoryAssignment = ClassAssignment & { class_id: string };

const memory = {
  classes: [] as MemoryClass[],
  members: [] as MemoryMember[],
  assignments: [] as MemoryAssignment[],
};

let schemaReady = false;

/**
 * Classroom tables are created by supabase/migrations/004 and granted to the
 * runtime role by 005. The app never runs DDL: it only verifies (read-only,
 * once per isolate) that the tables exist and are usable, and otherwise
 * fails with a clear 503 (ClassroomSchemaError) instead of a raw pg error.
 */
async function ensureTables() {
  if (!dbEnabled() || schemaReady) return;
  await verifyClassroomSchema((sql, params) => dbQuery(sql, params));
  schemaReady = true;
}

function newJoinCode() {
  return `CLS-${randomBytes(6).toString("hex").toUpperCase()}`;
}

function newTeacherCode() {
  return `TCH-${randomBytes(8).toString("hex").toUpperCase()}`;
}

export async function createClass(input: {
  name: string;
  gradeBand?: string;
  jurisdiction?: string;
}) {
  const name = input.name.trim().slice(0, 80);
  if (name.length < 2) throw new Error("Class name is too short");
  const row: MemoryClass = {
    id: randomUUID(),
    join_code: newJoinCode(),
    teacher_code: newTeacherCode(),
    name,
    grade_band: input.gradeBand?.trim().slice(0, 12) || null,
    jurisdiction: input.jurisdiction?.trim().slice(0, 60) || null,
    focus_component_id: null,
    focus_skill: null,
    focus_lesson: null,
    created_at: new Date().toISOString(),
  };
  if (!dbEnabled()) {
    memory.classes.push(row);
  } else {
    await ensureTables();
    await dbQuery(
      `insert into amc_classes (id, join_code, teacher_code, name, grade_band, jurisdiction)
       values ($1::uuid, $2, $3, $4, $5, $6)`,
      [row.id, row.join_code, row.teacher_code, row.name, row.grade_band, row.jurisdiction],
    );
  }
  return {
    classId: row.id,
    name: row.name,
    joinCode: row.join_code,
    teacherCode: row.teacher_code,
    gradeBand: row.grade_band,
    jurisdiction: row.jurisdiction,
  };
}

async function classByJoin(code: string): Promise<ClassRow | null> {
  const key = code.trim().toUpperCase();
  if (!dbEnabled()) {
    return memory.classes.find((c) => c.join_code.toUpperCase() === key) ?? null;
  }
  await ensureTables();
  const { rows } = await dbQuery<ClassRow>(
    `select * from amc_classes where upper(join_code) = upper($1) limit 1`,
    [key],
  );
  return rows[0] ?? null;
}

async function classByTeacher(code: string): Promise<ClassRow | null> {
  const key = code.trim().toUpperCase();
  if (!key.startsWith("TCH-")) return null;
  if (!dbEnabled()) {
    return memory.classes.find((c) => c.teacher_code.toUpperCase() === key) ?? null;
  }
  await ensureTables();
  const { rows } = await dbQuery<ClassRow>(
    `select * from amc_classes where upper(teacher_code) = upper($1) limit 1`,
    [key],
  );
  return rows[0] ?? null;
}

export async function joinClass(input: {
  joinCode: string;
  learnerId: string;
  learnerToken?: string;
}) {
  if (!isValidLearnerId(input.learnerId)) throw new Error("invalid learner");
  const check = verifyLearnerToken(input.learnerId, input.learnerToken);
  if (!check.ok) throw new Error("Sign in with your learner code and PIN first");
  const learner = await loadLearnerById(input.learnerId);
  if (!learner) throw new Error("learner not found");
  const klass = await classByJoin(input.joinCode);
  if (!klass) throw new Error("Class code not found");

  if (!dbEnabled()) {
    const count = memory.members.filter((m) => m.class_id === klass.id).length;
    if (count >= MAX_STUDENTS) throw new Error("This class is full");
    if (!memory.members.some((m) => m.class_id === klass.id && m.learner_id === learner.id)) {
      memory.members.push({
        class_id: klass.id,
        learner_id: learner.id,
        public_code: learner.publicCode,
      });
    }
  } else {
    const { rows } = await dbQuery<{ n: string }>(
      `select count(*)::text as n from amc_class_learners where class_id = $1::uuid`,
      [klass.id],
    );
    const already = await dbQuery(
      `select 1 from amc_class_learners where class_id = $1::uuid and learner_id = $2::uuid`,
      [klass.id, learner.id],
    );
    if (!already.rows.length && Number(rows[0]?.n ?? 0) >= MAX_STUDENTS) {
      throw new Error("This class is full");
    }
    await dbQuery(
      `insert into amc_class_learners (class_id, learner_id, public_code)
       values ($1::uuid, $2::uuid, $3)
       on conflict (class_id, learner_id) do nothing`,
      [klass.id, learner.id, learner.publicCode],
    );
  }
  return { className: klass.name, joinCode: klass.join_code };
}

async function membersOf(classId: string) {
  if (!dbEnabled()) {
    return memory.members.filter((m) => m.class_id === classId);
  }
  const { rows } = await dbQuery<{ learner_id: string; public_code: string }>(
    `select learner_id, public_code from amc_class_learners where class_id = $1::uuid`,
    [classId],
  );
  return rows.map((r) => ({
    class_id: classId,
    learner_id: r.learner_id,
    public_code: r.public_code,
  }));
}

async function assignmentsOf(classId: string): Promise<ClassAssignment[]> {
  if (!dbEnabled()) {
    return memory.assignments
      .filter((a) => a.class_id === classId)
      .map((a) => {
        const rest: Record<string, unknown> = { ...a };
        delete rest.class_id;
        return rest as unknown as ClassAssignment;
      });
  }
  const { rows } = await dbQuery<{
    id: string;
    component_id: string;
    skill: string;
    note: string | null;
    created_at: string;
  }>(
    `select id, component_id, skill, note, created_at
     from amc_class_assignments
     where class_id = $1::uuid
     order by created_at desc
     limit 20`,
    [classId],
  );
  return rows.map((r) => ({
    id: r.id,
    componentId: r.component_id,
    skill: r.skill,
    note: r.note,
    createdAt: new Date(r.created_at).toISOString(),
  }));
}

/**
 * A member whose row is merely unreadable is skipped (null), but a database
 * outage must surface (→ 503) instead of silently rendering an empty roster.
 */
function rethrowIfDbDown(err: unknown): null {
  if (isDbTimeoutError(err)) throw err;
  return null;
}

export async function rosterForTeacher(teacherCode: string): Promise<ClassRoster | null> {
  const klass = await classByTeacher(teacherCode);
  if (!klass) return null;
  const members = await membersOf(klass.id);
  const gapLists = [];
  const students = [];
  for (const member of members) {
    const learner = isValidLearnerId(member.learner_id)
      ? await loadLearnerById(member.learner_id).catch(rethrowIfDbDown)
      : null;
    const loaded = isValidLearnerId(member.learner_id)
      ? await loadLcMastery(member.learner_id).catch(rethrowIfDbDown)
      : null;
    const reports = loaded
      ? analyzeRootGaps({
          posteriors: loaded.posteriors,
          jurisdiction: klass.jurisdiction || undefined,
          grade: learner?.currentGrade,
          maxReports: 3,
        })
      : [];
    gapLists.push(
      reports.map((r) => ({
        kind: r.kind,
        suggestion: r.suggestion,
        rootLabel: r.root?.label ?? null,
        componentId: r.root?.lcId ?? r.diagnostics[0]?.lcId ?? null,
      })),
    );
    students.push({
      publicCode: member.public_code,
      grade: learner?.currentGrade ?? null,
      gapCount: reports.length,
    });
  }
  return {
    name: klass.name,
    joinCode: klass.join_code,
    gradeBand: klass.grade_band,
    jurisdiction: klass.jurisdiction,
    students,
    sharedGaps: tallySharedGaps(gapLists),
    assignments: await assignmentsOf(klass.id),
    focusLesson: klass.focus_lesson,
    focusSkill: klass.focus_skill,
  };
}

export async function assignPractice(input: {
  teacherCode: string;
  componentId: string;
  skill: string;
  note?: string;
}) {
  const klass = await classByTeacher(input.teacherCode);
  if (!klass) return null;
  const item: MemoryAssignment = {
    id: randomUUID(),
    class_id: klass.id,
    componentId: input.componentId.trim().slice(0, 80),
    skill: input.skill.trim().slice(0, 240),
    note: input.note?.trim().slice(0, 240) || null,
    createdAt: new Date().toISOString(),
  };
  if (!item.componentId || !item.skill) throw new Error("skill is required");
  if (!getStandardIndex().components.has(item.componentId)) {
    throw new Error("Unknown skill: componentId was not found in the catalog");
  }
  if (!dbEnabled()) memory.assignments.push(item);
  else {
    await dbQuery(
      `insert into amc_class_assignments (id, class_id, component_id, skill, note)
       values ($1::uuid, $2::uuid, $3, $4, $5)`,
      [item.id, klass.id, item.componentId, item.skill, item.note],
    );
  }
  return {
    id: item.id,
    skill: item.skill,
    componentId: item.componentId,
    note: item.note,
    createdAt: item.createdAt,
  };
}

export async function saveFocusLesson(input: {
  teacherCode: string;
  componentId: string;
  skill: string;
  markdown: string;
}) {
  const klass = await classByTeacher(input.teacherCode);
  if (!klass) return null;
  klass.focus_component_id = input.componentId;
  klass.focus_skill = input.skill;
  klass.focus_lesson = input.markdown;
  if (dbEnabled()) {
    await dbQuery(
      `update amc_classes
       set focus_component_id = $2, focus_skill = $3, focus_lesson = $4
       where id = $1::uuid`,
      [klass.id, input.componentId, input.skill, input.markdown],
    );
  }
  return klass;
}

export async function assignmentsForLearner(learnerId: string, learnerToken?: string) {
  if (!isValidLearnerId(learnerId)) throw new Error("invalid learner");
  const check = verifyLearnerToken(learnerId, learnerToken);
  if (!check.ok) throw new Error("Sign in with your learner code and PIN first");
  if (dbEnabled()) await ensureTables();
  const memberships = !dbEnabled()
    ? memory.members.filter((m) => m.learner_id === learnerId)
    : (
        await dbQuery<{ class_id: string }>(
          `select class_id from amc_class_learners where learner_id = $1::uuid`,
          [learnerId],
        )
      ).rows;
  const classes = [];
  for (const member of memberships) {
    const classId = "class_id" in member ? member.class_id : "";
    const klass = !dbEnabled()
      ? memory.classes.find((c) => c.id === classId)
      : (
          await dbQuery<ClassRow>(`select * from amc_classes where id = $1::uuid`, [classId])
        ).rows[0];
    if (!klass) continue;
    classes.push({
      name: klass.name,
      joinCode: klass.join_code,
      assignments: await assignmentsOf(klass.id),
    });
  }
  return { classes };
}

export async function exportForTeacher(teacherCode: string) {
  const roster = await rosterForTeacher(teacherCode);
  if (!roster) return null;
  return buildClassExport({
    name: roster.name,
    gradeBand: roster.gradeBand,
    jurisdiction: roster.jurisdiction,
    studentCount: roster.students.length,
    gaps: roster.sharedGaps,
    assignments: roster.assignments,
    lesson: roster.focusLesson,
  });
}

export type TeacherPaceRow = {
  learnerLabel: string;
  grade: string;
  gapCount: number;
  masteredCount: number;
  totalLcs: number;
  remaining: Estimate;
};

/** Real mastery + pace rows for the teacher classroom pace action. */
export async function paceRowsForTeacher(teacherCode: string): Promise<TeacherPaceRow[] | null> {
  const klass = await classByTeacher(teacherCode);
  if (!klass) return null;
  const members = await membersOf(klass.id);
  const rows: TeacherPaceRow[] = [];
  for (const member of members) {
    const learner = isValidLearnerId(member.learner_id)
      ? await loadLearnerById(member.learner_id).catch(rethrowIfDbDown)
      : null;
    const loaded = isValidLearnerId(member.learner_id)
      ? await loadLcMastery(member.learner_id).catch(rethrowIfDbDown)
      : null;
    const grade = learner?.currentGrade || klass.grade_band?.replace(/[^0-9K].*$/, "") || "8";
    const jurisdiction = klass.jurisdiction || learner?.jurisdiction || "Multi-State";
    const pack = await selectLearningComponentsByGrade(grade, jurisdiction);
    const lcs = pack.components.map((c) => ({
      id: c.id,
      posterior: loaded?.posteriors.get(c.id),
    }));
    const masteredCount = lcs.filter(
      (lc) => lc.posterior && classifyMastery(lc.posterior) === "mastered",
    ).length;
    const reports = loaded
      ? analyzeRootGaps({
          posteriors: loaded.posteriors,
          jurisdiction: klass.jurisdiction || undefined,
          grade: learner?.currentGrade,
          maxReports: 3,
        })
      : [];
    const paceMinutes = isValidLearnerId(member.learner_id)
      ? await loadLearnerPaceMinutes(member.learner_id, lcs.map((lc) => lc.id))
      : null;
    rows.push({
      learnerLabel: member.public_code,
      grade,
      gapCount: reports.length,
      masteredCount,
      totalLcs: lcs.length,
      remaining: estimateRemaining({
        grade,
        lcs: lcs.length ? lcs : [{ id: member.public_code }],
        paceMinutes,
        seed: `${member.public_code}:${grade}`,
      }),
    });
  }
  return rows;
}
