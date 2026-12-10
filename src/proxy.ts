// Runs before every request: per-request CSP nonce, defensive headers, no-store, and an optional
// operator-controlled access gate (HTTP Basic, compared as a SHA-256 digest in constant time).
import { createHash, timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { parseAccessGate } from "./lib/access-gate";

const OPEN_PATHS = new Set(["/api/health", "/api/ready"]);

function authorized(request: NextRequest, expectedSha256: string): boolean {
  const header = request.headers.get("authorization") ?? "";
  const match = /^Basic ([A-Za-z0-9+/=]{1,1024})$/.exec(header);
  if (!match) return false;
  const decoded = Buffer.from(match[1]!, "base64").toString("utf8");
  const actual = createHash("sha256").update(decoded).digest();
  return timingSafeEqual(actual, Buffer.from(expectedSha256, "hex"));
}

export function proxy(request: NextRequest): NextResponse {
  const gate = parseAccessGate(process.env.TIWIZI_WEB_ACCESS_SHA256);
  if (!OPEN_PATHS.has(request.nextUrl.pathname)) {
    // Fail closed: an invalid gate setting must not silently open the application.
    if (gate.mode === "invalid")
      return new NextResponse("Service misconfigured", {
        status: 503,
        headers: { "cache-control": "no-store" },
      });
    if (gate.mode === "on" && !authorized(request, gate.sha256))
      return new NextResponse("Authentication required", {
        status: 401,
        headers: {
          "www-authenticate":
            'Basic realm="Tiwizi Web Verifier", charset="UTF-8"',
          "cache-control": "no-store",
        },
      });
  }

  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const csp = [
    "default-src 'none'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'`,
    `style-src 'self' 'nonce-${nonce}'`,
    "img-src 'self' data:",
    "font-src 'self'",
    "connect-src 'self'",
    "form-action 'self'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
    "object-src 'none'",
  ].join("; ");

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("content-security-policy", csp);
  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set("content-security-policy", csp);
  response.headers.set("cache-control", "no-store");
  response.headers.set("x-content-type-options", "nosniff");
  response.headers.set("x-frame-options", "DENY");
  response.headers.set("referrer-policy", "no-referrer");
  response.headers.set(
    "permissions-policy",
    "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
  );
  response.headers.set("cross-origin-opener-policy", "same-origin");
  response.headers.set("cross-origin-resource-policy", "same-origin");
  return response;
}

export const config = {
  matcher: [{ source: "/((?!_next/static|_next/image|favicon.ico).*)" }],
};
