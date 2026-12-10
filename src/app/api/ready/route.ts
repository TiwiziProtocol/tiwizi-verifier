import { getRuntime } from "@/lib/runtime";
import { jsonResponse } from "@/lib/verify-service";

export const dynamic = "force-dynamic";

let cache: { at: number; ready: boolean } | undefined;

/** Readiness: configuration is valid and the configured verifier reports itself ready. */
export async function GET(): Promise<Response> {
  const state = getRuntime();
  if (!state)
    return jsonResponse(503, { status: "not_ready", reason: "configuration" });
  if (!cache || Date.now() - cache.at > 2000) {
    let ready = false;
    try {
      const response = await fetch(`${state.config.verifierBaseUrl}/ready`, {
        redirect: "manual",
        cache: "no-store",
        signal: AbortSignal.timeout(3000),
      });
      await response.body?.cancel();
      ready = response.status === 200;
    } catch {
      ready = false;
    }
    cache = { at: Date.now(), ready };
  }
  return cache.ready
    ? jsonResponse(200, { status: "ready" })
    : jsonResponse(503, { status: "not_ready", reason: "verifier" });
}
