#!/usr/bin/env node
/**
 * TD6: 13-month time-on-task aggregation & retention CLI.
 * Defaults to --dry-run (reads only, writes nothing). Pass --apply to upsert
 * amc_pace_population and purge amc_time_events older than 13 months.
 */
import { execFileSync } from "node:child_process";

const apply = process.argv.includes("--apply");
// `tsx -e` compiles as CJS, which rejects top-level await (P17-B3): wrap it.
const code = `
  (async () => {
    const { runTimeRetention } = await import("./src/lib/time-retention");
    const res = await runTimeRetention({ dryRun: ${!apply} });
    console.log(JSON.stringify(res, null, 2));
  })().catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  });
`;
execFileSync("npx", ["tsx", "-e", code], { stdio: "inherit" });
