import { NextResponse } from "next/server";

/**
 * Shared "the AI could not produce usable content" response.
 *
 * Generate routes must NEVER substitute placeholder / template questions
 * when the model fails (bad key, quota, timeout, invalid or too-short
 * output): a made-up item with a made-up answer key would be graded and
 * written into the learner's mastery. They answer 502/503 instead, with a
 * stable machine-readable `code` and `retryable: true` so the UI can show
 * the message plus a Retry button. Vietnamese first, then English (app
 * convention for learner-facing text).
 */
export const LLM_UNAVAILABLE = "LLM_UNAVAILABLE";

export const LLM_QUESTIONS_FAILED_TEXT =
  "AI chưa tạo được câu hỏi lúc này, nên chưa thể bắt đầu bài. Em hãy bấm Thử lại sau ít giây. The AI could not generate questions right now — please retry in a few seconds.";

export const LLM_QUIZ_FAILED_TEXT =
  "AI chưa tạo được bài luyện tập lúc này. Em hãy bấm Thử lại sau ít giây. The AI could not generate the practice quiz right now — please retry in a few seconds.";

export const LLM_CONTENT_FAILED_TEXT =
  "AI chưa tạo được nội dung lúc này. Em hãy bấm Thử lại sau ít giây. The AI could not generate this content right now — please retry in a few seconds.";

/** Thrown by skills when no usable AI content could be produced (no key, LLM error, invalid output). Never replaced by a template. */
export class LlmContentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LlmContentError";
  }
}

export function llmFailureResponse(
  message: string,
  status: 502 | 503 = 502,
): NextResponse {
  return NextResponse.json(
    { error: message, code: LLM_UNAVAILABLE, retryable: true },
    { status, headers: { "Retry-After": "5", "Cache-Control": "no-store" } },
  );
}

/** True for upstream errors that a second identical call cannot fix (bad key, quota, 4xx). */
export function isNonRetryableLlmError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  const m = /LLM API error (\d{3})/.exec(msg);
  if (!m) return false;
  const code = Number(m[1]);
  return code >= 400 && code < 500 && code !== 408;
}
