import { after } from "next/server";
import { logError } from "@/lib/log-safe";

/**
 * P17-B4: run background work (question-bank ingest, stats) after the response
 * is sent, while keeping the serverless invocation alive until it finishes.
 * A bare un-awaited promise can be frozen by Vercel once the response ends,
 * so nothing gets written. after() from next/server keeps it alive.
 * Outside a Next.js request scope (unit tests, scripts) after() throws, so
 * fall back to running the work and return its promise for the caller.
 */
export function scheduleAfterResponse(
  task: () => Promise<unknown>,
  label = "background task",
): Promise<void> | void {
  const run = async () => {
    try {
      await task();
    } catch (err) {
      logError(label + " failed", err);
    }
  };
  try {
    after(run);
    return;
  } catch {
    return run();
  }
}
