// Server-side integration with the Tiwizi verification API. This is the only place that holds the
// verifier token and the only place that talks to the verifier. The browser supplies exactly one
// thing: the credential. Endpoint, policy, token, timeouts and limits are operator configuration.
import { BodyTimeoutError, BodyTooLargeError, readBounded } from "./body";
import type { WebConfig } from "./config";
import {
  MAX_REQUEST_BYTES,
  checkCredentialObject,
  isRecord,
} from "./credential";
import { ConcurrencyGate, FixedWindowLimiter } from "./rate-limit";
import { parseVerificationResult, type ErrorCode } from "./result";

const UPSTREAM_RESPONSE_LIMIT = 128 * 1024;

export interface VerifyRuntime {
  readonly config: WebConfig;
  readonly limiter: FixedWindowLimiter;
  readonly gate: ConcurrencyGate;
  readonly fetchImpl?: typeof fetch;
}

export function createRuntime(config: WebConfig): VerifyRuntime {
  return {
    config,
    limiter: new FixedWindowLimiter(config.rateLimitPerMinute),
    gate: new ConcurrencyGate(config.maxConcurrent),
  };
}

const STATUS_FOR: Record<ErrorCode, number> = {
  ORIGIN_NOT_ALLOWED: 403,
  UNAUTHENTICATED: 401,
  UNSUPPORTED_MEDIA_TYPE: 415,
  PAYLOAD_TOO_LARGE: 413,
  INVALID_REQUEST: 400,
  REQUEST_TIMEOUT: 408,
  CREDENTIAL_REJECTED: 422,
  RATE_LIMITED: 429,
  SERVICE_BUSY: 503,
  SERVICE_UNAVAILABLE: 503,
  SERVICE_MISCONFIGURED: 503,
  TIMEOUT: 504,
  UNEXPECTED_RESPONSE: 502,
  INTERNAL_ERROR: 500,
};

export function jsonResponse(
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      ...headers,
    },
  });
}

function failure(
  requestId: string,
  code: ErrorCode,
  extra: Record<string, string> = {},
): Response {
  return jsonResponse(STATUS_FOR[code], { error: { code, requestId } }, extra);
}

function clientKey(request: Request, hops: number): string {
  if (hops === 0) return "global";
  const forwarded = (request.headers.get("x-forwarded-for") ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  // The entry `hops` from the right was appended by the nearest trusted proxy.
  return forwarded[forwarded.length - hops] ?? "global";
}

/**
 * Same-origin check for the state-changing endpoint (CSRF and cross-site abuse of the token).
 *
 * - Configured deployment (`TIWIZI_WEB_ALLOWED_ORIGINS` set): the `Origin` header must equal one
 *   configured origin EXACTLY (scheme, host and port). Host and forwarded headers are not consulted.
 * - Unconfigured deployment: the origin's scheme must equal the scheme this server received the
 *   request on, and its host must equal the `Host` header. Behind TLS termination this refuses
 *   everything by design; configure the public origin instead.
 */
export function originAllowed(request: Request, config: WebConfig): boolean {
  const site = request.headers.get("sec-fetch-site");
  if (site !== null && site !== "same-origin") return false;
  const origin = request.headers.get("origin");
  if (!origin) return false;
  if (config.allowedOrigins.length > 0)
    return config.allowedOrigins.includes(origin);
  let parsed: URL;
  let received: URL;
  try {
    parsed = new URL(origin);
    received = new URL(request.url);
  } catch {
    return false;
  }
  if (parsed.origin !== origin) return false;
  const host = request.headers.get("host");
  return (
    host !== null &&
    parsed.protocol === received.protocol &&
    parsed.host === host
  );
}

function log(requestId: string, outcome: string, startedAt: number) {
  // Fixed fields only: never the credential, its identifiers, tokens or upstream error text.
  console.info(
    JSON.stringify({
      event: "VERIFY",
      requestId,
      outcome,
      ms: Date.now() - startedAt,
    }),
  );
}

export async function handleVerify(
  request: Request,
  runtime: VerifyRuntime,
): Promise<Response> {
  const requestId = crypto.randomUUID();
  const startedAt = Date.now();
  const done = (response: Response, outcome: string) => {
    log(requestId, outcome, startedAt);
    return response;
  };
  const { config } = runtime;

  if (!originAllowed(request, config))
    return done(failure(requestId, "ORIGIN_NOT_ALLOWED"), "ORIGIN_NOT_ALLOWED");
  const contentType = (request.headers.get("content-type") ?? "")
    .split(";")[0]
    ?.trim()
    .toLowerCase();
  if (contentType !== "application/json")
    return done(
      failure(requestId, "UNSUPPORTED_MEDIA_TYPE"),
      "UNSUPPORTED_MEDIA_TYPE",
    );

  const limit = runtime.limiter.consume(
    clientKey(request, config.trustedProxyHops),
  );
  if (!limit.allowed)
    return done(
      failure(requestId, "RATE_LIMITED", {
        "retry-after": String(limit.retryAfterSeconds),
      }),
      "RATE_LIMITED",
    );
  const release = runtime.gate.tryEnter();
  if (!release)
    return done(
      failure(requestId, "SERVICE_BUSY", { "retry-after": "1" }),
      "SERVICE_BUSY",
    );

  try {
    let text: string;
    try {
      text = await readBounded(
        request.body,
        request.headers.get("content-length"),
        MAX_REQUEST_BYTES,
        request.signal,
        config.bodyDeadlineMs,
      );
    } catch (error) {
      const code: ErrorCode =
        error instanceof BodyTooLargeError
          ? "PAYLOAD_TOO_LARGE"
          : error instanceof BodyTimeoutError
            ? "REQUEST_TIMEOUT"
            : "INVALID_REQUEST";
      return done(failure(requestId, code), code);
    }
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      return done(failure(requestId, "INVALID_REQUEST"), "INVALID_REQUEST");
    }
    if (
      !isRecord(body) ||
      Object.keys(body).length !== 1 ||
      !Object.hasOwn(body, "credential")
    )
      return done(failure(requestId, "INVALID_REQUEST"), "INVALID_REQUEST");
    const checked = checkCredentialObject(body.credential);
    if (!checked.ok)
      return done(
        failure(
          requestId,
          checked.problem === "TOO_LARGE"
            ? "PAYLOAD_TOO_LARGE"
            : "CREDENTIAL_REJECTED",
        ),
        "CREDENTIAL_REJECTED",
      );

    const timeout = AbortSignal.timeout(config.upstreamTimeoutMs);
    const signal = AbortSignal.any([request.signal, timeout]);
    let upstream: Response;
    try {
      upstream = await (runtime.fetchImpl ?? fetch)(
        `${config.verifierBaseUrl}/v1/credentials/verify`,
        {
          method: "POST",
          headers: {
            authorization: `Bearer ${config.verifierToken}`,
            "content-type": "application/json",
            accept: "application/json",
          },
          body: JSON.stringify({ credential: checked.credential }),
          redirect: "manual",
          cache: "no-store",
          signal,
        },
      );
    } catch {
      const code: ErrorCode = timeout.aborted
        ? "TIMEOUT"
        : "SERVICE_UNAVAILABLE";
      return done(failure(requestId, code), code);
    }

    let upstreamText = "";
    try {
      upstreamText = await readBounded(
        upstream.body,
        null,
        UPSTREAM_RESPONSE_LIMIT,
        signal,
        config.upstreamTimeoutMs,
      );
    } catch {
      upstreamText = "";
    }
    let upstreamJson: unknown = null;
    try {
      upstreamJson = JSON.parse(upstreamText);
    } catch {
      upstreamJson = null;
    }

    if (upstream.status === 200) {
      // HTTP 200 is only the envelope: it is a verification outcome only when it matches the
      // documented contract exactly.
      const result = parseVerificationResult(upstreamJson);
      if (!result)
        return done(
          failure(requestId, "UNEXPECTED_RESPONSE"),
          "UNEXPECTED_RESPONSE",
        );
      return done(jsonResponse(200, { result, requestId }), "COMPLETED");
    }

    const code = mapUpstreamFailure(upstream.status);
    const retry = upstream.headers.get("retry-after");
    return done(
      failure(
        requestId,
        code,
        retry && /^\d{1,4}$/.test(retry) ? { "retry-after": retry } : {},
      ),
      code,
    );
  } catch {
    return done(failure(requestId, "INTERNAL_ERROR"), "INTERNAL_ERROR");
  } finally {
    release();
  }
}

/** Upstream failure → fixed code. The upstream's own message is never relayed. */
export function mapUpstreamFailure(status: number): ErrorCode {
  switch (status) {
    case 400:
    case 422:
      return "CREDENTIAL_REJECTED";
    case 413:
      return "PAYLOAD_TOO_LARGE";
    case 401:
    case 403:
    case 415:
      // The operator's token or the verifier's configuration is wrong; the user cannot fix it.
      return "SERVICE_MISCONFIGURED";
    case 429:
      return "SERVICE_BUSY";
    case 503:
      return "SERVICE_UNAVAILABLE";
    case 504:
      return "TIMEOUT";
    default:
      return status >= 500 ? "SERVICE_UNAVAILABLE" : "UNEXPECTED_RESPONSE";
  }
}
