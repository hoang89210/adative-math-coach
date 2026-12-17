import { createHmac, randomBytes, randomUUID, scryptSync, timingSafeEqual } from "crypto";
import fs from "fs";
import path from "path";
import { get, list, put } from "@vercel/blob";
import type { CoverageReport } from "./analytics/coverage";
import { dbEnabled, dbQuery, isDbTimeoutError, withDbClient } from "./db/client";
import { logError } from "./log-safe";

import type { GradeResult } from "./types/quiz";

export type MasteryStatus = "unknown" | "emerging" | "mastered" | "stale";

export type ComponentMasteryEntry = {
  status: MasteryStatus;
  correct: number;
  attempts: number;
  lastAt: string;
  lastGrade: string;
};

export type LearnerProfile = {
  id: string;
  publicCode: string;
  pinHash: string;
  pinSalt: string;
  createdAt: string;
  updatedAt: string;
  currentGrade?: string;
  jurisdiction?: string;
  sessionIds: string[];
  componentMastery: Record<string, ComponentMasteryEntry>;
  coverageHistory: Array<{
    at: string;
    sessionId: string;
    grade: string;
    overallPct: number;
  }>;
};

const memory = new Map<string, LearnerProfile>();

function blobEnabled() {
  return Boolean(process.env.BLOB_READ_WRITE_TOKEN?.trim());
}

function learnersDir() {
  if (process.env.VERCEL) return path.join("/tmp", "amc-learners");
  return path.join(process.cwd(), "data", "learners");
}

function ensureDir() {
  const d = learnersDir();
  if (!fs.existsSync(d)) fs.mkdirSync(d, { recursive: true });
  return d;
}

function hashPin(pin: string, salt: string) {
  return scryptSync(pin, salt, 32).toString("hex");
}

let publicCodeForTests: (() => string) | null = null;
/** Test-only: force the generated public codes (collision tests). */
export function setPublicCodeGeneratorForTests(fn: (() => string) | null) {
  publicCodeForTests = fn;
}

function makePublicCode() {
  if (publicCodeForTests) return publicCodeForTests();
  const raw = randomBytes(3).toString("hex").toUpperCase();
  return `MATH-${raw}`;
}

function blobPath(id: string) {
  return `learners/${id}.json`;
}

/** Blob SDK calls used here; swappable in tests (no network). */
type LearnerBlobApi = { get: typeof get; list: typeof list; put: typeof put };
let blobApi: LearnerBlobApi = { get, list, put };
export function setLearnerBlobApiForTests(api: LearnerBlobApi) {
  blobApi = api;
}

/**
 * Bug 8: code -> id index so a lookup reads two small files instead of
 * downloading every learner. The path is an HMAC of the code keyed by the
 * (server-only) Blob token, so public URLs cannot be enumerated from codes.
 */
function codeIndexPath(code: string) {
  const digest = createHmac("sha256", process.env.BLOB_READ_WRITE_TOKEN?.trim() ?? "")
    .update(`amc-learner-code:${code.trim().toUpperCase()}`)
    .digest("hex")
    .slice(0, 40);
  return `learner-codes/${digest}.json`;
}

/** One full scan per instance backfills the index for pre-index learners. */
let blobIndexBackfilled = false;

export function resetLearnersMemoryForTests() {
  memory.clear();
  blobIndexBackfilled = false;
}

async function blobReadJson<T>(pathname: string): Promise<T | null> {
  const result = await blobApi.get(pathname, {
    access: "public",
    useCache: false,
    token: process.env.BLOB_READ_WRITE_TOKEN,
  });
  if (!result || result.statusCode !== 200 || !result.stream) return null;
  return JSON.parse(await new Response(result.stream).text()) as T;
}

async function blobWriteJson(pathname: string, value: unknown) {
  await blobApi.put(pathname, JSON.stringify(value), {
    access: "public",
    addRandomSuffix: false,
    allowOverwrite: true,
    contentType: "application/json",
    cacheControlMaxAge: 60,
    token: process.env.BLOB_READ_WRITE_TOKEN,
  });
}

/**
 * Per-instance cache, ONLY without a DB (Blob / local-fs). With a DB the row
 * is the source of truth: a serverless instance holding a stale copy used to
 * read it back and write it over sessions / mastery saved by another
 * instance (same rule as session-store).
 */
function cacheProfile(p: LearnerProfile) {
  if (dbEnabled()) return;
  memory.set(p.id, p);
  memory.set(p.publicCode.toUpperCase(), p);
}

function rowToProfile(row: Record<string, unknown>): LearnerProfile {
  return {
    id: String(row.id),
    publicCode: String(row.public_code),
    pinHash: String(row.pin_hash),
    pinSalt: String(row.pin_salt),
    createdAt: new Date(String(row.created_at)).toISOString(),
    updatedAt: new Date(String(row.updated_at)).toISOString(),
    currentGrade: row.current_grade ? String(row.current_grade) : undefined,
    jurisdiction: row.jurisdiction ? String(row.jurisdiction) : undefined,
    sessionIds: Array.isArray(row.session_ids)
      ? (row.session_ids as string[])
      : typeof row.session_ids === "string"
        ? (JSON.parse(row.session_ids) as string[])
        : [],
    componentMastery:
      (row.component_mastery as LearnerProfile["componentMastery"]) || {},
    coverageHistory:
      (row.coverage_history as LearnerProfile["coverageHistory"]) || [],
  };
}

async function pgSave(profile: LearnerProfile) {
  await dbQuery(
    `insert into amc_learners (
      id, public_code, pin_hash, pin_salt, current_grade, jurisdiction,
      component_mastery, coverage_history, session_ids, created_at, updated_at
    ) values (
      $1::uuid, $2, $3, $4, $5, $6,
      $7::jsonb, $8::jsonb, $9::jsonb,
      coalesce($10::timestamptz, now()), now()
    )
    on conflict (id) do update set
      public_code = excluded.public_code,
      pin_hash = excluded.pin_hash,
      pin_salt = excluded.pin_salt,
      current_grade = excluded.current_grade,
      jurisdiction = excluded.jurisdiction,
      component_mastery = excluded.component_mastery,
      coverage_history = excluded.coverage_history,
      session_ids = excluded.session_ids,
      updated_at = now()`,
    [
      profile.id,
      profile.publicCode,
      profile.pinHash,
      profile.pinSalt,
      profile.currentGrade || null,
      profile.jurisdiction || null,
      JSON.stringify(profile.componentMastery || {}),
      JSON.stringify(profile.coverageHistory || []),
      JSON.stringify(profile.sessionIds || []),
      profile.createdAt || null,
    ],
  );
}

async function pgLoadById(id: string): Promise<LearnerProfile | null> {
  const r = await dbQuery(`select * from amc_learners where id = $1::uuid`, [
    id,
  ]);
  if (!r.rows[0]) return null;
  return rowToProfile(r.rows[0] as Record<string, unknown>);
}

async function pgLoadByCode(code: string): Promise<LearnerProfile | null> {
  const r = await dbQuery(
    `select * from amc_learners where upper(public_code) = upper($1) limit 1`,
    [code],
  );
  if (!r.rows[0]) return null;
  return rowToProfile(r.rows[0] as Record<string, unknown>);
}

async function saveLearner(profile: LearnerProfile) {
  profile.updatedAt = new Date().toISOString();
  cacheProfile(profile);

  if (dbEnabled()) {
    await pgSave(profile);
    return profile;
  }

  if (blobEnabled()) {
    await blobWriteJson(blobPath(profile.id), profile);
    await blobWriteJson(codeIndexPath(profile.publicCode), { id: profile.id });
    return profile;
  }

  try {
    ensureDir();
    fs.writeFileSync(
      path.join(learnersDir(), `${profile.id}.json`),
      JSON.stringify(profile, null, 2),
      "utf8",
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(
      `Learner save failed (${msg}). On Vercel set POSTGRES_URL (Supabase).`,
    );
  }
  return profile;
}

async function loadById(id: string): Promise<LearnerProfile | null> {
  if (dbEnabled()) {
    try {
      return await pgLoadById(id);
    } catch (err) {
      if (isDbTimeoutError(err)) throw err;
      logError("pg learner load failed", err);
      return null;
    }
  }

  if (memory.has(id)) return memory.get(id)!;

  if (blobEnabled()) {
    try {
      const p = await blobReadJson<LearnerProfile>(blobPath(id));
      if (!p) return null;
      cacheProfile(p);
      return p;
    } catch {
      return null;
    }
  }

  try {
    const file = path.join(learnersDir(), `${id}.json`);
    if (!fs.existsSync(file)) return null;
    const p = JSON.parse(fs.readFileSync(file, "utf8")) as LearnerProfile;
    cacheProfile(p);
    return p;
  } catch {
    return null;
  }
}

/**
 * Load a learner by id. Returns null when not found; throws on DB timeout /
 * unavailability so callers can answer 503 instead of "not found".
 */
export async function loadLearnerById(
  id: string,
): Promise<LearnerProfile | null> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
    return null;
  }
  return loadById(id);
}

export async function findLearnerByCode(
  code: string,
): Promise<LearnerProfile | null> {
  const key = code.trim().toUpperCase();

  if (dbEnabled()) {
    try {
      return await pgLoadByCode(key);
    } catch (err) {
      if (isDbTimeoutError(err)) throw err;
      return null;
    }
  }

  if (memory.has(key)) return memory.get(key)!;

  if (blobEnabled()) {
    try {
      const entry = await blobReadJson<{ id?: string }>(codeIndexPath(key));
      if (entry?.id) {
        const p = await loadById(String(entry.id));
        if (p && p.publicCode.toUpperCase() === key) return p;
      }
      if (blobIndexBackfilled) return null;
      // Learners saved before the index existed: one full scan per instance,
      // writing their index entries, then misses are answered from the index.
      let hit: LearnerProfile | null = null;
      let cursor: string | undefined;
      do {
        const listed = await blobApi.list({
          prefix: "learners/",
          cursor,
          token: process.env.BLOB_READ_WRITE_TOKEN,
        });
        for (const b of listed.blobs) {
          const p = await blobReadJson<LearnerProfile>(b.pathname).catch(() => null);
          if (!p?.publicCode) continue;
          cacheProfile(p);
          await blobWriteJson(codeIndexPath(p.publicCode), { id: p.id }).catch((err) =>
            logError("learner code index backfill failed", err),
          );
          if (p.publicCode.toUpperCase() === key) hit = p;
        }
        cursor = listed.hasMore ? listed.cursor : undefined;
      } while (cursor);
      blobIndexBackfilled = true;
      return hit;
    } catch {
      return null;
    }
  }

  try {
    ensureDir();
    for (const f of fs.readdirSync(learnersDir())) {
      if (!f.endsWith(".json")) continue;
      const p = JSON.parse(
        fs.readFileSync(path.join(learnersDir(), f), "utf8"),
      ) as LearnerProfile;
      cacheProfile(p);
      if (p.publicCode.toUpperCase() === key) return p;
    }
  } catch {
    return null;
  }
  return null;
}

export async function createLearner(params: {
  pin: string;
  grade?: string;
  jurisdiction?: string;
}): Promise<{ profile: LearnerProfile; pin: string }> {
  const pin = params.pin.replace(/\D/g, "");
  if (pin.length < 4 || pin.length > 6) {
    throw new Error("PIN must be 4–6 digits");
  }
  const salt = randomBytes(8).toString("hex");
  const id = randomUUID();
  const profile: LearnerProfile = {
    id,
    publicCode: "",
    pinHash: hashPin(pin, salt),
    pinSalt: salt,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    currentGrade: params.grade,
    jurisdiction: params.jurisdiction,
    sessionIds: [],
    componentMastery: {},
    coverageHistory: [],
  };
  // Bug 9: codes are 3 random bytes, so collisions happen. A taken code gets
  // a fresh one (DB: unique violation on public_code; other stores: checked
  // first so another learner's code is never re-pointed).
  for (let attempt = 1; ; attempt++) {
    profile.publicCode = makePublicCode();
    if (!dbEnabled() && (await findLearnerByCode(profile.publicCode))) {
      if (attempt >= PUBLIC_CODE_ATTEMPTS) throw new Error("Could not allocate a learner code. Try again.");
      continue;
    }
    try {
      await saveLearner(profile);
      return { profile, pin };
    } catch (err) {
      if (!isPublicCodeConflict(err) || attempt >= PUBLIC_CODE_ATTEMPTS) throw err;
    }
  }
}

const PUBLIC_CODE_ATTEMPTS = 5;

function isPublicCodeConflict(err: unknown) {
  const e = err as { code?: string; constraint?: string; message?: string };
  return e?.code === "23505" && /public_code/.test(String(e.constraint ?? e.message ?? ""));
}

export async function verifyLearnerPin(
  code: string,
  pin: string,
): Promise<LearnerProfile | null> {
  const profile = await findLearnerByCode(code);
  if (!profile) return null;
  const attempt = hashPin(pin.replace(/\D/g, ""), profile.pinSalt);
  const a = Buffer.from(attempt, "hex");
  const b = Buffer.from(profile.pinHash, "hex");
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  return profile;
}

type MergeParams = {
  learnerId: string;
  sessionId: string;
  grade: string;
  result: GradeResult;
  coverage?: CoverageReport | null;
};

/**
 * With a DB: read the row FOR UPDATE, apply the diagnostic and write it back
 * in one transaction, so concurrent merges for the same learner (two
 * instances, two tabs) never overwrite each other. Only the fields a merge
 * changes are written.
 */
async function pgMergeDiagnostic(params: MergeParams): Promise<LearnerProfile> {
  return withDbClient(async (client) => {
    await client.query("begin");
    try {
      const r = await client.query(
        `select * from amc_learners where id = $1::uuid for update`,
        [params.learnerId],
      );
      if (!r.rows[0]) throw new Error("learner not found");
      const profile = applyDiagnostic(rowToProfile(r.rows[0] as Record<string, unknown>), params);
      await client.query(
        `update amc_learners
            set current_grade = $2,
                component_mastery = $3::jsonb,
                coverage_history = $4::jsonb,
                session_ids = $5::jsonb,
                updated_at = now()
          where id = $1::uuid`,
        [
          profile.id,
          profile.currentGrade || null,
          JSON.stringify(profile.componentMastery || {}),
          JSON.stringify(profile.coverageHistory || []),
          JSON.stringify(profile.sessionIds || []),
        ],
      );
      await client.query("commit");
      return profile;
    } catch (err) {
      await client.query("rollback").catch(() => undefined);
      throw err;
    }
  });
}

export async function mergeDiagnosticIntoLearner(params: MergeParams) {
  if (dbEnabled()) return pgMergeDiagnostic(params);

  const profile = await loadById(params.learnerId);
  if (!profile) throw new Error("learner not found");
  applyDiagnostic(profile, params);
  await saveLearner(profile);
  return profile;
}

/** Pure: fold one graded diagnostic into a learner profile (mutates and returns it). */
function applyDiagnostic(profile: LearnerProfile, params: MergeParams): LearnerProfile {
  if (!profile.sessionIds.includes(params.sessionId)) {
    profile.sessionIds.push(params.sessionId);
  }
  profile.currentGrade = params.grade;

  for (const row of params.result.byComponent) {
    const prev = profile.componentMastery[row.componentId] ?? {
      status: "unknown" as MasteryStatus,
      correct: 0,
      attempts: 0,
      lastAt: new Date().toISOString(),
      lastGrade: params.grade,
    };
    prev.attempts += row.total;
    prev.correct += row.correct;
    prev.lastAt = new Date().toISOString();
    prev.lastGrade = params.grade;
    const rate = prev.attempts ? prev.correct / prev.attempts : 0;
    if (row.mastered || rate >= 0.85) prev.status = "mastered";
    else prev.status = "emerging";
    profile.componentMastery[row.componentId] = prev;
  }

  if (params.coverage) {
    profile.coverageHistory.push({
      at: new Date().toISOString(),
      sessionId: params.sessionId,
      grade: params.grade,
      overallPct: params.coverage.overallPct,
    });
    profile.coverageHistory = profile.coverageHistory.slice(-20);
  }

  return profile;
}

export function publicLearnerView(profile: LearnerProfile) {
  const mastery = Object.entries(profile.componentMastery);
  return {
    publicCode: profile.publicCode,
    currentGrade: profile.currentGrade,
    jurisdiction: profile.jurisdiction,
    sessionCount: profile.sessionIds.length,
    mastered: mastery.filter(([, m]) => m.status === "mastered").length,
    emerging: mastery.filter(([, m]) => m.status === "emerging").length,
    coverageHistory: profile.coverageHistory,
    recentMastery: mastery
      .sort((a, b) => b[1].lastAt.localeCompare(a[1].lastAt))
      .slice(0, 20)
      .map(([componentId, m]) => ({ componentId, ...m })),
  };
}
