export type MathPart = { kind: "text" | "math"; value: string; display?: boolean };

/**
 * Splits text into plain and LaTeX parts. Recognises $...$, $$...$$, \(...\) and \[...\].
 * A lone "$" (a price like "$5") stays plain text.
 */
export function splitMath(input: string): MathPart[] {
  const parts: MathPart[] = [];
  const re = /\$\$([^$]+?)\$\$|\\\[([\s\S]+?)\\\]|\\\(([\s\S]+?)\\\)|\$([^$\n]*?[\\^_{][^$\n]*?)\$/g;
  let last = 0;
  for (const m of input.matchAll(re)) {
    const at = m.index ?? 0;
    if (at > last) parts.push({ kind: "text", value: input.slice(last, at) });
    const display = m[1] !== undefined || m[2] !== undefined;
    parts.push({ kind: "math", value: (m[1] ?? m[2] ?? m[3] ?? m[4] ?? "").trim(), display });
    last = at + m[0].length;
  }
  if (last < input.length) parts.push({ kind: "text", value: input.slice(last) });
  return parts;
}
