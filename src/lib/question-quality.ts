import { answersEquivalent, normalizeText } from "@/lib/answer-match";

/**
 * P13-B3 deterministic question-quality checks, shared by diagnostic parsing,
 * practice parsing, and the question-bank validate/serve gates.
 * Pure functions; never invent or repair content — they only drop bad items.
 */

const OPTION_PREFIX = /^\s*[a-h]\s*(?:[).]\s*|:(?=\s)\s+)/i;

export function stripChoicePrefix(option: string): string {
  return String(option ?? "").replace(OPTION_PREFIX, "").trim();
}

/**
 * True when two MCQ choices are the same answer: identical after prefix/space/
 * case normalization, or mathematically equivalent (1/2 vs 5/10, 0.5 vs 1/2).
 */
export function choicesEquivalent(a: string, b: string): boolean {
  const x = stripChoicePrefix(a);
  const y = stripChoicePrefix(b);
  if (!x || !y) return false;
  if (normalizeText(x) === normalizeText(y)) return true;
  const rx = parseRatio(x);
  const ry = parseRatio(y);
  if (rx && ry) return ratiosEquivalent(rx, ry);
  // A ratio is never the same choice as a plain number or text.
  if (rx || ry) return false;
  return answersEquivalent(x, y);
}

/**
 * Parse a ratio "a:b" or "a:b:c" (optional spaces around ":"), with integer or
 * decimal parts. Returns null for anything else (times like "3:10 pm" too).
 */
function parseRatio(text: string): bigint[] | null {
  const t = text.trim();
  if (!/^\d+(?:\.\d+)?(?:\s*:\s*\d+(?:\.\d+)?)+$/.test(t)) return null;
  const parts = t.split(":").map((p) => p.trim());
  if (parts.length < 2 || parts.length > 4) return null;
  // Scale decimals to integers with a common power of ten, exactly.
  const decimals = Math.max(...parts.map((p) => (p.split(".")[1] ?? "").length));
  const vals = parts.map((p) => {
    const [w, f = ""] = p.split(".");
    return BigInt(w + f.padEnd(decimals, "0"));
  });
  if (vals.every((v) => v === BigInt(0))) return null;
  return vals;
}

/** a:b == ka:kb (order matters: 3:10 is not 10:3). Exact BigInt cross-products. */
function ratiosEquivalent(a: bigint[], b: bigint[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    for (let j = i + 1; j < a.length; j++) {
      if (a[i] * b[j] !== a[j] * b[i]) return false;
    }
  }
  return true;
}

/** True when any pair of MCQ choices is duplicated or mathematically equivalent. */
export function hasDuplicateOrEquivalentChoices(options: readonly string[] | undefined): boolean {
  if (!options || options.length < 2) return false;
  for (let i = 0; i < options.length; i++) {
    for (let j = i + 1; j < options.length; j++) {
      if (choicesEquivalent(options[i], options[j])) return true;
    }
  }
  return false;
}

const VISUAL_NOUN =
  "(?:box[- ]?plots?|dot[- ]?plots?|line[- ]?plots?|stem[- ]and[- ]leaf(?:\\s+plots?)?|histograms?|bar\\s+(?:graphs?|charts?)|pie\\s+(?:charts?|graphs?)|scatter\\s*plots?|coordinate\\s+(?:planes?|grids?)|number\\s+lines?|diagrams?|figures?|pictures?|images?|illustrations?|drawings?|graphs?|tables?|charts?|plots?)";

const VISUAL_PATTERNS: RegExp[] = [
  // "the box plot below", "diagram above", "graph shown", "table given below", "figure shown above"
  new RegExp(
    "\\b" + VISUAL_NOUN + "\\b(?:\\s+(?:shown|given|pictured|displayed|provided))?\\s+(?:below|above|shown|pictured)\\b",
    "i",
  ),
  // "below is a histogram", "above are the diagrams"
  new RegExp(
    "\\b(?:below|above)\\s*[,:]?\\s+(?:is|are)\\s+(?:the\\s+|a\\s+|an\\s+)?" + VISUAL_NOUN + "\\b",
    "i",
  ),
  // "shown below", "as shown", "pictured above", "see the figure"
  /\b(?:as\s+shown|shown\s+(?:below|above|here)|pictured\s+(?:below|above|here)|see\s+(?:the\s+)?(?:figure|diagram|image|picture|graph|table|chart)(?:\s+(?:below|above))?)\b/i,
  // "from the diagram above", "look at the table below", "according to the graph shown".
  // P17-B2: only when a deictic (below/above/shown/...) follows, so inline data
  // ("use the table: x: 0, 1, 2") or concept questions are not rejected.
  new RegExp(
    "\\b(?:according\\s+to|based\\s+on|refer(?:ring)?\\s+to|use|using|look\\s+at|from)\\s+(?:the\\s+)?" +
      VISUAL_NOUN +
      "(?:\\s+(?:shown|given|pictured|displayed|provided))?\\s+(?:below|above|shown|pictured|here)\\b",
    "i",
  ),
];

const EMBEDDED_VISUAL = /<svg\b|<img\b|<table\b|!\[[^\]]*\]\(|data:image\//i;

/** True when the text points at a visual that is not actually included. */
export function referencesMissingVisual(text: string): boolean {
  const t = String(text ?? "");
  if (!t || EMBEDDED_VISUAL.test(t)) return false;
  if (!VISUAL_PATTERNS.some((re) => re.test(t))) return false;
  // Grade 8 fix: "From the table below, ...: x: 0, 1, 2, 3; y: 5, 7, 9, 11"
  // says "below" but writes the data out inline, so nothing is missing.
  return !hasInlineDataListing(t);
}

/**
 * True when the text writes a data set out inline: a labelled series
 * ("x: 0, 1, 2"), a list of coordinate pairs ("(1, 2), (3, 4)"), or a list of
 * at least three numbers ("3, 3, 4, 5").
 */
export function hasInlineDataListing(text: string): boolean {
  const t = String(text ?? "");
  if (/[a-z]\s*[:=]\s*-?\d+(?:\.\d+)?(?:\s*[,;]\s*-?\d+(?:\.\d+)?)+/i.test(t)) return true;
  const pairs = t.match(/\(\s*-?\d+(?:\.\d+)?\s*,\s*-?\d+(?:\.\d+)?\s*\)/g) ?? [];
  if (pairs.length >= 2) return true;
  return /-?\d+(?:\.\d+)?(?:\s*,\s*-?\d+(?:\.\d+)?){2,}/.test(t);
}

export type QualityIssue =
  | "duplicate_or_equivalent_choices"
  | "missing_visual"
  | "arithmetic_key_mismatch"
  | "arithmetic_answer_missing";

/** Returns the first quality issue for an item, or null when it is acceptable. */
export function questionQualityIssue(item: {
  question: string;
  options?: readonly string[];
  correct_answer?: string;
  answer?: string;
}): QualityIssue | null {
  if (referencesMissingVisual(item.question)) return "missing_visual";
  if (item.options?.some((o) => referencesMissingVisual(o))) return "missing_visual";
  if (hasDuplicateOrEquivalentChoices(item.options)) return "duplicate_or_equivalent_choices";
  return arithmeticKeyIssue(item);
}

// ---------------------------------------------------------------------------
// P17-B1: deterministic, 0-LLM arithmetic verifier (exact BigInt rationals).
// ---------------------------------------------------------------------------

type Frac = { n: bigint; d: bigint };

function gcd(a: bigint, b: bigint): bigint {
  let x = a < BigInt(0) ? -a : a;
  let y = b < BigInt(0) ? -b : b;
  while (y) [x, y] = [y, x % y];
  return x || BigInt(1);
}

function frac(n: bigint, d: bigint): Frac | null {
  if (d === BigInt(0)) return null;
  if (d < BigInt(0)) {
    n = -n;
    d = -d;
  }
  const g = gcd(n, d);
  return { n: n / g, d: d / g };
}

function decimalToFrac(text: string): Frac | null {
  const m = /^(\d*)(?:\.(\d+))?$/.exec(text);
  if (!m || (!m[1] && !m[2])) return null;
  const whole = m[1] || "0";
  const decimals = m[2] ?? "";
  const d = BigInt(10) ** BigInt(decimals.length);
  return frac(BigInt(whole + decimals), d);
}

type Tok =
  | { t: "num"; v: Frac }
  | { t: "op"; v: "+" | "-" | "*" | "/" }
  | { t: "lp" }
  | { t: "rp" };

const MAX_EXPR_LEN = 80;

function tokenize(expr: string): Tok[] | null {
  const src = expr
    .replace(/[×·]/g, "*")
    .replace(/÷/g, "/")
    .replace(/[−–]/g, "-")
    .replace(/,/g, "");
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    if (/[\d.]/.test(c)) {
      const m = /^(?:\d+(?:\.\d+)?|\.\d+)(?:\s+(\d+)\s*\/\s*(\d+))?/.exec(src.slice(i));
      if (!m) return null;
      let v = decimalToFrac(m[0].split(/\s/)[0]);
      if (!v) return null;
      if (m[1] && m[2]) {
        // mixed number "1 1/2"
        const f = frac(BigInt(m[1]), BigInt(m[2]));
        if (!f) return null;
        v = frac(v.n * f.d + f.n * v.d, v.d * f.d);
        if (!v) return null;
      }
      out.push({ t: "num", v });
      i += m[0].length;
      continue;
    }
    if (c === "+" || c === "-" || c === "*" || c === "/") {
      out.push({ t: "op", v: c });
      i++;
      continue;
    }
    if (c === "(" || c === "[") {
      out.push({ t: "lp" });
      i++;
      continue;
    }
    if (c === ")" || c === "]") {
      out.push({ t: "rp" });
      i++;
      continue;
    }
    return null; // variables, words, unknown symbols -> not pure arithmetic
  }
  return out;
}

/** Recursive-descent exact evaluator. Returns null on any syntax problem. */
export function evaluateArithmetic(expr: string): Frac | null {
  if (!expr || expr.length > MAX_EXPR_LEN) return null;
  const toks = tokenize(expr);
  if (!toks || !toks.length) return null;
  let pos = 0;
  const peek = () => toks[pos];
  const mul = (a: Frac, b: Frac) => frac(a.n * b.n, a.d * b.d);
  const div = (a: Frac, b: Frac) => (b.n === BigInt(0) ? null : frac(a.n * b.d, a.d * b.n));
  const add = (a: Frac, b: Frac, sign: bigint) => frac(a.n * b.d + sign * b.n * a.d, a.d * b.d);

  function primary(): Frac | null {
    const tk = peek();
    if (!tk) return null;
    if (tk.t === "op" && (tk.v === "-" || tk.v === "+")) {
      pos++;
      const v = primary();
      if (!v) return null;
      return tk.v === "-" ? { n: -v.n, d: v.d } : v;
    }
    if (tk.t === "num") {
      pos++;
      return tk.v;
    }
    if (tk.t === "lp") {
      pos++;
      const v = sum();
      if (!v || peek()?.t !== "rp") return null;
      pos++;
      return v;
    }
    return null;
  }
  function product(): Frac | null {
    let left = primary();
    if (!left) return null;
    while (peek()?.t === "op" && ((peek() as { v: string }).v === "*" || (peek() as { v: string }).v === "/")) {
      const op = (toks![pos] as { v: string }).v;
      pos++;
      const right = primary();
      if (!right) return null;
      left = op === "*" ? mul(left, right) : div(left, right);
      if (!left) return null;
    }
    return left;
  }
  function sum(): Frac | null {
    let left = product();
    if (!left) return null;
    while (peek()?.t === "op" && ((peek() as { v: string }).v === "+" || (peek() as { v: string }).v === "-")) {
      const op = (toks![pos] as { v: string }).v;
      pos++;
      const right = product();
      if (!right) return null;
      left = add(left, right, op === "+" ? BigInt(1) : -BigInt(1));
      if (!left) return null;
    }
    return left;
  }
  const result = sum();
  if (!result || pos !== toks.length) return null;
  return result;
}

const EVAL_CUE =
  /^\s*(?:what\s+is|evaluate(?:\s+the\s+expression)?|calculate|compute|find\s+the\s+value\s+of|simplify|solve)\s*:?\s*(.+?)\s*[?.!]?\s*$/i;

/**
 * If the prompt is unambiguously a pure arithmetic evaluation ("What is 1/10 +
 * 3/100?", "Evaluate the expression: 3 × (4 + 5) - 6."), return its exact
 * value as a string ("13/100", "21"). Otherwise null (skip, never reject).
 */
export function pureArithmeticValue(question: string): string | null {
  const m = EVAL_CUE.exec(String(question ?? "").trim());
  if (!m) return null;
  const body = m[1].trim().replace(/=\s*$/, "").trim();
  // Allow a trailing unit-free "= ?" form only; reject anything with letters.
  if (!body || /[a-z]/i.test(body.replace(/[×÷]/g, ""))) return null;
  if (!/[+\-−–×*÷/]/.test(body.replace(/^\s*-/, "")) && !/\d\s*\/\s*\d/.test(body)) return null;
  if (!/[+\-−–×*÷]/.test(body) && !/\d\s*\/\s*\d\s*[+\-−–×*÷/]/.test(body)) return null;
  const v = evaluateArithmetic(body);
  if (!v) return null;
  return v.d === BigInt(1) ? v.n.toString() : v.n.toString() + "/" + v.d.toString();
}

const UNIT_TAIL =
  /\s*(?:degrees?|°|cm²|cm2|square\s+\w+|cubic\s+\w+|cm|mm|km|m|inches|inch|in|feet|foot|ft|yards?|yd|miles?|dollars?|cents?|units?|%)\.?\s*$/i;

/** Strip an option prefix and a trailing unit so "B) 13/100 cm" -> "13/100". */
function answerCore(text: string): string {
  return stripChoicePrefix(String(text ?? "")).replace(UNIT_TAIL, "").trim();
}

/**
 * P17-B1: for pure-arithmetic prompts, the key (and for MCQ at least one
 * choice) must equal the exactly computed value.
 */
export function arithmeticKeyIssue(item: {
  question: string;
  correct_answer?: string;
  answer?: string;
  options?: readonly string[];
}): "arithmetic_key_mismatch" | "arithmetic_answer_missing" | null {
  const value = pureArithmeticValue(item.question);
  if (value === null) return null;
  const key = answerCore(item.correct_answer ?? item.answer ?? "");
  if (!key) return null;
  if (!answersEquivalent(value, key)) return "arithmetic_key_mismatch";
  if (item.options?.length) {
    const hasValue = item.options.some((o) => answersEquivalent(value, answerCore(o)));
    if (!hasValue) return "arithmetic_answer_missing";
  }
  return null;
}

/**
 * P17-B2: top-up across the bounded generation attempts. Keeps every valid
 * item from earlier attempts and adds new, non-duplicate items from the next
 * attempt, so a few quality drops do not discard the whole batch.
 */
export function mergeQuestionBatches<T extends { id: string; question: string }>(
  kept: T[],
  next: T[],
  prefix: string,
  max: number,
): T[] {
  const norm = (q: string) => q.trim().toLowerCase().replace(/\s+/g, " ");
  const seen = new Set(kept.map((q) => norm(q.question)));
  const out = [...kept];
  for (const q of next) {
    if (out.length >= max) break;
    const k = norm(q.question);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(q);
  }
  return out.map((q, i) => ({ ...q, id: `${prefix}${i + 1}` }));
}
