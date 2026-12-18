import { dbEnabled, dbQuery, noteDbTimeout } from "@/lib/db/client";
import { logError } from "@/lib/log-safe";
import { QBANK_STATUSES, type QbankStatus, type ValidQbankItem } from "./qbank-types";

/**
 * Q1 storage contract. The bank is an optimisation: any store failure behaves
 * like an empty bank (the caller falls back to the LLM). No runtime DDL, no
 * DELETE, and every statement touches only amc_* objects.
 */

export interface QuestionBankStore {
  /** true when a new row was inserted; false on a content_hash duplicate. */
  insert(item: ValidQbankItem, status?: QbankStatus): Promise<boolean>;
  findByHashes(hashes: string[]): Promise<Set<string>>;
  recentQuestionsForLc(lcId: string, limit?: number): Promise<string[]>;
  countsByStatus(): Promise<Record<QbankStatus, number>>;
  listVerified(lcIds: string[], limit?: number): Promise<VerifiedBankRow[]>;
  verifiedScaffold(lcId: string): Promise<{ question: string; body: unknown } | null>;
}

export type VerifiedBankRow = {
  id: string;
  lcId: string;
  kind: string;
  question: string;
  options: string[] | null;
  answer: string;
  explanation: string;
  difficultyEst: number;
};

const EMPTY_COUNTS = (): Record<QbankStatus, number> => ({
  candidate: 0,
  verified: 0,
  retired: 0,
});

const memoryItems = new Map<string, { item: ValidQbankItem; status: QbankStatus }>();

export const memoryQbankStore: QuestionBankStore = {
  async insert(item, status = "candidate") {
    if (memoryItems.has(item.contentHash)) return false;
    memoryItems.set(item.contentHash, { item, status });
    return true;
  },
  async findByHashes(hashes) {
    return new Set(hashes.filter((h) => memoryItems.has(h)));
  },
  async recentQuestionsForLc(lcId, limit = 60) {
    return [...memoryItems.values()]
      .filter((x) => x.item.lcId === lcId)
      .slice(-limit)
      .map((x) => x.item.question);
  },
  async countsByStatus() {
    const out = EMPTY_COUNTS();
    for (const { status } of memoryItems.values()) out[status] += 1;
    return out;
  },
  async listVerified(lcIds, limit = 60) {
    const want = new Set(lcIds);
    return [...memoryItems.values()]
      .filter((x) => x.status === "verified" && want.has(x.item.lcId))
      .slice(0, limit)
      .map((x) => ({
        id: x.item.id,
        lcId: x.item.lcId,
        kind: x.item.kind,
        question: x.item.question,
        options: x.item.options,
        answer: x.item.answer,
        explanation: x.item.explanation,
        difficultyEst: x.item.difficultyEst,
      }));
  },
  async verifiedScaffold(lcId) {
    const found = [...memoryItems.values()].find(
      (x) => x.status === "verified" && x.item.kind === "scaffold" && x.item.lcId === lcId,
    );
    return found ? { question: found.item.question, body: found.item.body ?? null } : null;
  },
};

const INSERT_SQL = `
insert into amc_question_bank (
  id, content_hash, kind, lc_id, lc_ids, grade, lc_grade, jurisdiction,
  standard_codes, lang, question, options, answer, explanation, body,
  misconception_id, difficulty_est, status, validation, gen_model,
  gen_prompt_version, gen_source, origin, verified_at
) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24)
on conflict (content_hash) do nothing
`;

export const pgQbankStore: QuestionBankStore = {
  async insert(item, status = "candidate") {
    const res = await dbQuery(INSERT_SQL, [
      item.id,
      item.contentHash,
      item.kind,
      item.lcId,
      item.lcIds ?? [],
      item.grade,
      item.lcGrade ?? null,
      item.jurisdiction ?? null,
      item.standardCodes ?? [],
      item.lang ?? "en",
      item.question,
      item.kind === "mcq" ? JSON.stringify(item.options ?? []) : null,
      item.answer,
      item.explanation,
      item.kind === "scaffold" ? JSON.stringify(item.body ?? {}) : null,
      item.misconceptionId ?? null,
      item.difficultyEst,
      status,
      JSON.stringify(item.validation),
      item.genModel ?? null,
      item.genPromptVersion ?? null,
      item.genSource ?? null,
      item.origin ?? null,
      status === "verified" ? new Date().toISOString() : null,
    ]);
    return (res.rowCount ?? 0) > 0;
  },
  async findByHashes(hashes) {
    if (!hashes.length) return new Set();
    const res = await dbQuery<{ content_hash: string }>(
      "select content_hash from amc_question_bank where content_hash = any($1::text[])",
      [hashes],
    );
    return new Set(res.rows.map((r) => r.content_hash));
  },
  async recentQuestionsForLc(lcId, limit = 60) {
    const res = await dbQuery<{ question: string }>(
      `select question from amc_question_bank
        where lc_id = $1 and status in ('candidate','verified')
        order by created_at desc limit $2`,
      [lcId, Math.max(1, Math.min(60, limit))],
    );
    return res.rows.map((r) => r.question);
  },
  async countsByStatus() {
    const out = EMPTY_COUNTS();
    const res = await dbQuery<{ status: string; n: number }>(
      "select status, count(*)::int as n from amc_question_bank group by status",
    );
    for (const row of res.rows) {
      if ((QBANK_STATUSES as readonly string[]).includes(row.status)) {
        out[row.status as QbankStatus] = Number(row.n);
      }
    }
    return out;
  },
  async listVerified(lcIds, limit = 60) {
    if (!lcIds.length) return [];
    const res = await dbQuery<{
      id: string;
      lc_id: string;
      kind: string;
      question: string;
      options: string[] | null;
      answer: string;
      explanation: string;
      difficulty_est: number;
    }>(
      `select id, lc_id, kind, question, options, answer, explanation, difficulty_est
         from amc_question_bank
        where status = 'verified' and lc_id = any($1::text[])
        order by created_at desc
        limit $2`,
      [lcIds, Math.max(1, Math.min(200, limit))],
    );
    return res.rows.map((r) => ({
      id: r.id,
      lcId: r.lc_id,
      kind: r.kind,
      question: r.question,
      options: Array.isArray(r.options) ? r.options : null,
      answer: r.answer,
      explanation: r.explanation,
      difficultyEst: r.difficulty_est,
    }));
  },
  async verifiedScaffold(lcId) {
    const res = await dbQuery<{ question: string; body: unknown }>(
      `select question, body from amc_question_bank
        where status = 'verified' and kind = 'scaffold' and lc_id = $1
        order by verified_at desc nulls last
        limit 1`,
      [lcId],
    );
    return res.rows[0] ?? null;
  },
};

let override: QuestionBankStore | null = null;
let backoffUntil = 0;
const BACKOFF_MS = 60_000;

/** Test-only: replace the store (null restores Postgres). */
export function setQbankStoreForTests(store: QuestionBankStore | null) {
  override = store;
}

export function resetQbankStoreForTests() {
  override = null;
  backoffUntil = 0;
  memoryItems.clear();
}

function activeStore(): QuestionBankStore {
  return override ?? pgQbankStore;
}

async function ready(): Promise<boolean> {
  if (override) return true;
  if (!dbEnabled()) return false;
  if (Date.now() < backoffUntil) return false;
  try {
    const res = await dbQuery<{ t: string | null }>(
      "select to_regclass('amc_question_bank')::text as t",
    );
    if (!res.rows[0]?.t) {
      backoffUntil = Date.now() + BACKOFF_MS;
      return false;
    }
    return true;
  } catch (err) {
    noteDbTimeout(err);
    backoffUntil = Date.now() + BACKOFF_MS;
    return false;
  }
}

function failOpen<T>(fallback: T, label: string, err: unknown): T {
  logError(`question bank ${label} failed`, err);
  return fallback;
}

/** Safe wrappers: a broken/missing bank is indistinguishable from an empty one. */
export const qbank = {
  async insert(item: ValidQbankItem, status: QbankStatus = "candidate") {
    if (!(await ready())) return false;
    try {
      return await activeStore().insert(item, status);
    } catch (err) {
      return failOpen(false, "insert", err);
    }
  },
  async findByHashes(hashes: string[]) {
    if (!hashes.length || !(await ready())) return new Set<string>();
    try {
      return await activeStore().findByHashes(hashes);
    } catch (err) {
      return failOpen(new Set<string>(), "findByHashes", err);
    }
  },
  async recentQuestionsForLc(lcId: string, limit = 60) {
    if (!(await ready())) return [];
    try {
      return await activeStore().recentQuestionsForLc(lcId, limit);
    } catch (err) {
      return failOpen([], "recentQuestionsForLc", err);
    }
  },
  async countsByStatus() {
    if (!(await ready())) return EMPTY_COUNTS();
    try {
      return await activeStore().countsByStatus();
    } catch (err) {
      return failOpen(EMPTY_COUNTS(), "countsByStatus", err);
    }
  },
  async listVerified(lcIds: string[], limit = 60) {
    if (!lcIds.length || !(await ready())) return [];
    try {
      return await activeStore().listVerified(lcIds, limit);
    } catch (err) {
      return failOpen([], "listVerified", err);
    }
  },
  async verifiedScaffold(lcId: string) {
    if (!(await ready())) return null;
    try {
      return await activeStore().verifiedScaffold(lcId);
    } catch (err) {
      return failOpen(null, "verifiedScaffold", err);
    }
  },
};
