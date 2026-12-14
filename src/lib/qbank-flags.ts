/** Q1 flag parsing. Defaults to `off`, so Q1 changes no route behavior. */

export const QBANK_MODES = ["off", "fill", "on"] as const;
export type QbankMode = (typeof QBANK_MODES)[number];

export function parseQbankMode(value: unknown): QbankMode | null {
  const v = typeof value === "string" ? value.trim().toLowerCase() : "";
  return (QBANK_MODES as readonly string[]).includes(v) ? (v as QbankMode) : null;
}

function isProduction(): boolean {
  // Production is identified by the Vercel environment, not NODE_ENV: local
  // `next start` also sets NODE_ENV=production but must allow the A/B header.
  return process.env.VERCEL_ENV === "production";
}

/**
 * `x-qbank` is a preview-only override for Nga's A/B checks. It has no effect
 * in production. An invalid value is ignored, never treated as `on`.
 */
export function qbankMode(headers?: { get(name: string): string | null }): QbankMode {
  if (headers && !isProduction()) {
    const override = parseQbankMode(headers.get("x-qbank"));
    if (override) return override;
  }
  return parseQbankMode(process.env.QBANK_MODE) ?? "off";
}

export function qbankEnabled(mode: QbankMode): boolean {
  return mode !== "off";
}
