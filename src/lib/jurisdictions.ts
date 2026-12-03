export const DEFAULT_JURISDICTION = "Multi-State";

const ALIASES: Record<string, string> = {
  ccss: DEFAULT_JURISDICTION,
  "common core": DEFAULT_JURISDICTION,
  "common-core": DEFAULT_JURISDICTION,
  "multi state": DEFAULT_JURISDICTION,
  multistate: DEFAULT_JURISDICTION,
  "multi-state": DEFAULT_JURISDICTION,
};

export type JurisdictionResolution =
  | { ok: true; value: string }
  | { ok: false; error: string };

/**
 * Map a client jurisdiction string onto a catalog name.
 * Empty input becomes Multi-State. Unknown names are rejected.
 */
export function resolveJurisdiction(
  input: string | undefined | null,
  known: readonly string[],
): JurisdictionResolution {
  const list = known.map((j) => j.trim()).filter(Boolean);
  const byLower = new Map(list.map((j) => [j.toLowerCase(), j]));
  const raw = String(input ?? "").trim();
  if (!raw || raw.toLowerCase() === "all") {
    const fallback = byLower.get(DEFAULT_JURISDICTION.toLowerCase()) ?? list[0];
    if (!fallback) return { ok: false, error: "No jurisdictions are loaded" };
    return { ok: true, value: fallback };
  }
  const alias = ALIASES[raw.toLowerCase()];
  const key = (alias ?? raw).toLowerCase();
  const match = byLower.get(key);
  if (!match) {
    return { ok: false, error: `Unknown jurisdiction: ${raw}` };
  }
  return { ok: true, value: match };
}
