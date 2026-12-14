import { resolveOptionKey } from "@/lib/diagnostic-questions";
import { getStandardIndex } from "@/lib/data/learning-components";
import {
  contentHash,
  hasBannedString,
  isNearDuplicate,
  normalizeText,
  stripOptionPrefix,
} from "@/lib/qbank-fingerprint";
import {
  QBANK_VALIDATOR_VERSION,
  type RawQbankItem,
  type ValidationResult,
  type ValidQbankItem,
} from "@/lib/qbank-types";
import { takeModelSteps } from "@/lib/scaffolding";

/**
 * Q1 deterministic validation gate. Runs BEFORE anything is written to the
 * bank (and later before serving). No LLM call here: the LLM re-solve gate is
 * Q2. Rejecting is cheap and must never throw into the generation flow.
 */

const BAD_OPTION_PATTERN =
  /^(all of the above|none of the above|both [ab]|option [a-d]|choice \d+)$/i;

/** Numeric canonicalisation so 1/2, 0.5 and .5 are the same answer. */
function numericValue(raw: string): number | null {
  const s = stripOptionPrefix(raw)
    .replace(/[$,\s]/g, "")
    .toLowerCase();
  if (!s) return null;
  const percent = s.endsWith("%");
  const body = percent ? s.slice(0, -1) : s;
  const fraction = /^(-?\d+)\/(\d+)$/.exec(body);
  let value: number;
  if (fraction) {
    const denominator = Number(fraction[2]);
    if (!denominator) return null;
    value = Number(fraction[1]) / denominator;
  } else if (/^-?(?:\d+\.?\d*|\.\d+)$/.test(body)) {
    value = Number(body);
  } else {
    return null;
  }
  if (!Number.isFinite(value)) return null;
  return percent ? value / 100 : value;
}

function sameOption(a: string, b: string): boolean {
  const left = normalizeText(stripOptionPrefix(a));
  const right = normalizeText(stripOptionPrefix(b));
  if (left === right) return true;
  const na = numericValue(a);
  const nb = numericValue(b);
  return na !== null && nb !== null && na === nb;
}

type Options = {
  /** Already-stored items of this LC (max 60 by caller) for near-duplicate checks. */
  existing?: string[];
  /** Stable id for deterministic tests. */
  id?: string;
};

export function validateQuestion(
  raw: RawQbankItem,
  options: Options = {},
): ValidationResult {
  const reasons: string[] = [];
  const checks: Record<string, boolean> = {};
  const fail = (code: string) => {
    checks[code] = false;
    reasons.push(code);
  };
  const pass = (code: string) => {
    checks[code] = true;
  };

  const question = String(raw.question ?? "").trim();
  const explanation = String(raw.explanation ?? "").trim();
  const answer = String(raw.answer ?? "").trim();
  const optionsList = (raw.options ?? []).map((o) => String(o).trim()).filter(Boolean);

  if (question.length < 15 || question.length > 600) fail("question_length");
  else pass("question_length");

  if (explanation.length < 15 || normalizeText(explanation) === normalizeText(answer)) {
    fail("explanation");
  } else pass("explanation");

  if (!raw.kind || !["mcq", "short", "scaffold"].includes(raw.kind)) fail("kind");
  else pass("kind");
  if (!Number.isInteger(raw.difficultyEst) || raw.difficultyEst < 1 || raw.difficultyEst > 5) {
    fail("difficulty");
  } else pass("difficulty");
  if (!String(raw.grade ?? "").trim()) fail("grade");
  else pass("grade");
  if ((raw.standardCodes ?? []).length > 2) fail("standard_codes");
  else pass("standard_codes");

  const components = getStandardIndex().components;
  if (!components.has(raw.lcId)) fail("lc_id");
  else pass("lc_id");
  if ((raw.lcIds ?? []).some((id) => !components.has(id))) fail("lc_ids");
  else pass("lc_ids");

  if (
    hasBannedString(question) ||
    hasBannedString(explanation) ||
    hasBannedString(answer) ||
    optionsList.some((o) => hasBannedString(o))
  ) {
    fail("banned_string");
  } else pass("banned_string");

  if (raw.kind === "mcq") {
    if (optionsList.length < 3 || optionsList.length > 4) fail("mcq_option_count");
    else pass("mcq_option_count");
    if (optionsList.some((o) => o.length > 120)) fail("option_length");
    else pass("option_length");
    const stripped = optionsList.map(stripOptionPrefix);
    const resolved = resolveOptionKey(answer, stripped);
    if (!resolved) fail("answer_not_in_options");
    else pass("answer_not_in_options");
    if (stripped.some((o) => BAD_OPTION_PATTERN.test(o))) fail("bad_option");
    else pass("bad_option");
    let duplicate = false;
    for (let i = 0; i < stripped.length && !duplicate; i++) {
      for (let j = i + 1; j < stripped.length; j++) {
        if (sameOption(stripped[i], stripped[j])) {
          duplicate = true;
          break;
        }
      }
    }
    if (duplicate) fail("duplicate_option");
    else pass("duplicate_option");
  } else if (raw.kind === "short") {
    if (numericValue(answer) === null) fail("short_not_numeric");
    else pass("short_not_numeric");
  } else if (raw.kind === "scaffold") {
    const body = raw.body as
      | { workedExample?: { problem?: string; solution?: string }; steps?: unknown }
      | undefined;
    const problem = String(body?.workedExample?.problem ?? "");
    const solution = String(body?.workedExample?.solution ?? "");
    const steps = takeModelSteps(problem, solution, body?.steps);
    if (!problem || !solution || !steps || steps.length !== 2) fail("scaffold_steps");
    else pass("scaffold_steps");
    if (JSON.stringify(body ?? {}).includes("correct_answer")) fail("scaffold_key_leak");
    else pass("scaffold_key_leak");
  }

  if ((options.existing ?? []).some((prior) => isNearDuplicate(question, prior))) {
    fail("near_duplicate");
  } else pass("near_duplicate");

  if (reasons.length) return { ok: false, reasons };

  const normalizedAnswer =
    raw.kind === "mcq"
      ? normalizeText(stripOptionPrefix(answer))
      : normalizeText(numericValue(answer)?.toString() ?? answer);
  const value: ValidQbankItem = {
    ...raw,
    id: options.id ?? crypto.randomUUID(),
    options: raw.kind === "mcq" ? optionsList.map(stripOptionPrefix) : null,
    normalizedAnswer,
    contentHash: contentHash({
      kind: raw.kind,
      lcId: raw.lcId,
      question,
      options: optionsList,
      answer,
    }),
    validation: { validator_version: QBANK_VALIDATOR_VERSION, checks },
  };
  return { ok: true, value };
}
