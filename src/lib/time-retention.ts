import { dbEnabled, dbQuery } from "@/lib/db/client";
import { getStandardIndex } from "@/lib/data/learning-components";
import { clusterFromCode, gradeBandFor } from "@/lib/ttm";

/** TD6: aggregate raw time events into amc_pace_population and retain raw rows for 13 months. */
export const RETENTION_MONTHS = 13;

export type RawTimeSample = {
  lcId: string | null;
  surface: string;
  activeMs: number;
};

export type PopulationStat = {
  gradeBand: string;
  domain: string;
  kind: "item" | "instruction";
  n: number;
  medianSec: number;
  p25Sec: number;
  p75Sec: number;
  meanLn: number;
  sdLn: number;
};

function quantile(sorted: number[], p: number): number {
  if (!sorted.length) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor(p * (sorted.length - 1))));
  return sorted[idx];
}

function resolveBandAndDomain(lcId: string | null): { gradeBand: string; domain: string } {
  if (!lcId) return { gradeBand: "6-8", domain: "general" };
  const comp = getStandardIndex().components.get(lcId);
  const firstCode = comp?.relatedStandards.find((s) => s.code)?.code ?? "";
  const cluster = firstCode ? clusterFromCode(firstCode) : null;
  if (cluster) {
    const [grade, domain] = cluster.split(".");
    return { gradeBand: gradeBandFor(grade), domain: domain || "general" };
  }
  return { gradeBand: gradeBandFor(undefined), domain: "general" };
}

/** Pure aggregation of raw time samples into population pace stats. */
export function aggregatePopulationFromSamples(samples: RawTimeSample[]): PopulationStat[] {
  const buckets = new Map<string, { gradeBand: string; domain: string; kind: "item" | "instruction"; secs: number[] }>();
  for (const s of samples) {
    const sec = s.activeMs / 1000;
    if (!Number.isFinite(sec) || sec < 2 || sec > 1800) continue;
    const kind: "item" | "instruction" =
      s.surface === "study_sheet" || s.surface === "tutor" ? "instruction" : "item";
    const { gradeBand, domain } = resolveBandAndDomain(s.lcId);
    const key = `${gradeBand}|${domain}|${kind}`;
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = { gradeBand, domain, kind, secs: [] };
      buckets.set(key, bucket);
    }
    bucket.secs.push(sec);
  }
  const out: PopulationStat[] = [];
  for (const b of buckets.values()) {
    const sorted = [...b.secs].sort((a, b2) => a - b2);
    const lns = sorted.map((v) => Math.log(v));
    const meanLn = lns.reduce((acc, v) => acc + v, 0) / lns.length;
    const variance =
      lns.length > 1
        ? lns.reduce((acc, v) => acc + (v - meanLn) ** 2, 0) / (lns.length - 1)
        : 0;
    out.push({
      gradeBand: b.gradeBand,
      domain: b.domain,
      kind: b.kind,
      n: sorted.length,
      medianSec: quantile(sorted, 0.5),
      p25Sec: quantile(sorted, 0.25),
      p75Sec: quantile(sorted, 0.75),
      meanLn,
      sdLn: Math.sqrt(Math.max(0, variance)),
    });
  }
  return out;
}

export type RetentionResult = {
  dryRun: boolean;
  retentionMonths: number;
  cutoffIso: string;
  samplesRead: number;
  populationBuckets: number;
  expiredEvents: number;
  prunedEvents: number;
  pruneSkippedReason?: string;
};

export function cutoffDateForMonths(months = RETENTION_MONTHS, now = new Date()): Date {
  const d = new Date(now.getTime());
  d.setUTCMonth(d.getUTCMonth() - months);
  return d;
}

export async function runTimeRetention(options: {
  dryRun?: boolean;
  retentionMonths?: number;
  now?: Date;
} = {}): Promise<RetentionResult> {
  const dryRun = options.dryRun ?? true;
  const retentionMonths = options.retentionMonths ?? RETENTION_MONTHS;
  const cutoff = cutoffDateForMonths(retentionMonths, options.now);
  const cutoffIso = cutoff.toISOString();

  if (!dbEnabled()) {
    return {
      dryRun,
      retentionMonths,
      cutoffIso,
      samplesRead: 0,
      populationBuckets: 0,
      expiredEvents: 0,
      prunedEvents: 0,
      pruneSkippedReason: "db_disabled",
    };
  }

  const recent = await dbQuery<{ lc_id: string | null; surface: string; active_ms: number }>(
    `select lc_id, surface, active_ms
       from amc_time_events
      where outcome in ('correct', 'wrong')
        and active_ms >= 2000
        and created_at >= $1::timestamptz
      limit 50000`,
    [cutoffIso],
  );
  const stats = aggregatePopulationFromSamples(
    recent.rows.map((r) => ({ lcId: r.lc_id, surface: r.surface, activeMs: Number(r.active_ms) })),
  );

  const expiredRes = await dbQuery<{ n: string }>(
    `select count(*)::text as n from amc_time_events where created_at < $1::timestamptz`,
    [cutoffIso],
  );
  const expiredEvents = Number(expiredRes.rows[0]?.n ?? 0);

  if (dryRun) {
    return {
      dryRun: true,
      retentionMonths,
      cutoffIso,
      samplesRead: recent.rows.length,
      populationBuckets: stats.length,
      expiredEvents,
      prunedEvents: 0,
    };
  }

  for (const st of stats) {
    await dbQuery(
      `insert into amc_pace_population (
         grade_band, domain, kind, n, median_sec, p25_sec, p75_sec, mean_ln, sd_ln, refreshed_at
       ) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, now())
       on conflict (grade_band, domain, kind) do update set
         n = excluded.n,
         median_sec = excluded.median_sec,
         p25_sec = excluded.p25_sec,
         p75_sec = excluded.p75_sec,
         mean_ln = excluded.mean_ln,
         sd_ln = excluded.sd_ln,
         refreshed_at = now()`,
      [st.gradeBand, st.domain, st.kind, st.n, st.medianSec, st.p25Sec, st.p75Sec, st.meanLn, st.sdLn],
    );
  }

  let prunedEvents = 0;
  let pruneSkippedReason: string | undefined;
  if (expiredEvents > 0) {
    try {
      const del = await dbQuery(
        `delete from amc_time_events where created_at < $1::timestamptz`,
        [cutoffIso],
      );
      prunedEvents = del.rowCount ?? 0;
    } catch (err) {
      // amc_app intentionally has no DELETE grant; maintenance role runs actual purge.
      pruneSkippedReason = err instanceof Error ? err.message : "delete_not_permitted";
    }
  }

  return {
    dryRun: false,
    retentionMonths,
    cutoffIso,
    samplesRead: recent.rows.length,
    populationBuckets: stats.length,
    expiredEvents,
    prunedEvents,
    ...(pruneSkippedReason ? { pruneSkippedReason } : {}),
  };
}
