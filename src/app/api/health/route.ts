import { jsonResponse } from "@/lib/verify-service";

export const dynamic = "force-dynamic";

/** Liveness only: the process is up. Says nothing about the verifier dependency. */
export function GET(): Response {
  return jsonResponse(200, { status: "ok" });
}
