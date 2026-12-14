import { connection, NextResponse } from "next/server";
import {
  isServerKeyFallbackEnabled,
  isServerTestKeyEnabled,
} from "@/lib/server-test-key";
import { isTimeLoggingEnabled } from "@/lib/time-events";

/** Public client config. Only booleans — never expose key material. */
export async function GET() {
  await connection();
  return NextResponse.json({
    serverTestKeyEnabled: isServerTestKeyEnabled(),
    serverKeyFallbackEnabled: isServerKeyFallbackEnabled(),
    timeLogging: isTimeLoggingEnabled(),
  });
}
