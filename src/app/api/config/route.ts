import { connection, NextResponse } from "next/server";
import {
  isServerKeyFallbackEnabled,
  isServerTestKeyEnabled,
} from "@/lib/server-test-key";
import { isTimeLoggingEnabled } from "@/lib/time-events";
import { ttmEnabled } from "@/lib/ttm";
import { qbankMode } from "@/lib/qbank-flags";

/** Public client config. Only booleans — never expose key material. */
export async function GET() {
  await connection();
  return NextResponse.json({
    serverTestKeyEnabled: isServerTestKeyEnabled(),
    serverKeyFallbackEnabled: isServerKeyFallbackEnabled(),
    timeLogging: isTimeLoggingEnabled(),
    ttm: ttmEnabled(),
    qbankMode: qbankMode(),
  });
}
