import { NextResponse } from "next/server";
import { dbFailFastResponseInit, isDbTimeoutError } from "@/lib/db/client";
import { DB_UNAVAILABLE_MESSAGE } from "@/lib/api-errors";

/**
 * Response for a practice attempt whose LC evidence could NOT be written.
 * The score is still returned so the learner sees the result, but the HTTP
 * status is an error (503 when the DB is unavailable, 500 otherwise) and
 * `recorded:false` is explicit — never a 200 that looks saved.
 */
export function evidenceWriteFailedResponse(
  err: unknown,
  score: { correct: number; total: number },
): NextResponse {
  const dbDown = isDbTimeoutError(err);
  return NextResponse.json(
    {
      error: dbDown
        ? DB_UNAVAILABLE_MESSAGE
        : "Could not save your practice result. Please try again.",
      correct: score.correct,
      total: score.total,
      recorded: false,
    },
    dbDown ? dbFailFastResponseInit() : { status: 500 },
  );
}
