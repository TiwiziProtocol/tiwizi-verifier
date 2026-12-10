import { getRuntime } from "@/lib/runtime";
import { handleVerify, jsonResponse } from "@/lib/verify-service";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request): Promise<Response> {
  const state = getRuntime();
  if (!state)
    return jsonResponse(503, {
      error: { code: "SERVICE_MISCONFIGURED", requestId: crypto.randomUUID() },
    });
  return handleVerify(request, state);
}

export function GET(): Response {
  return jsonResponse(
    405,
    { error: { code: "METHOD_NOT_ALLOWED" } },
    { allow: "POST" },
  );
}
