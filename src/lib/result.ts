// Strict parsing of the verifier API's `200` body. A response is a verification outcome only if it
// matches the documented contract exactly; anything else is treated as "no result", never as a pass.
import { isRecord, sanitizeText } from "./credential";

export const PROOF = ["valid", "invalid", "unknown", "not_checked"] as const;
export const AUTHORIZATION = [
  "valid",
  "invalid",
  "unknown",
  "not_checked",
] as const;
export const STATUS = ["active", "revoked", "unknown"] as const;
export const TRUST = ["trusted", "untrusted"] as const;

export interface Issue {
  readonly code: string;
  readonly message: string;
}

export interface VerificationResult {
  readonly proof: (typeof PROOF)[number];
  readonly issuerAuthorization: (typeof AUTHORIZATION)[number];
  readonly status: (typeof STATUS)[number];
  readonly issuerTrust: (typeof TRUST)[number];
  readonly presenterIdentity: "not_checked";
  readonly claimAccuracy: "not_checked";
  readonly issues: readonly Issue[];
  readonly policyId: string;
  readonly checkedAt: string;
}

const KEYS = [
  "proof",
  "issuerAuthorization",
  "status",
  "issuerTrust",
  "presenterIdentity",
  "claimAccuracy",
  "issues",
  "policyId",
  "checkedAt",
];

function member<T extends readonly string[]>(
  list: T,
  value: unknown,
): value is T[number] {
  return (
    typeof value === "string" && (list as readonly string[]).includes(value)
  );
}

export function parseVerificationResult(
  value: unknown,
): VerificationResult | null {
  if (!isRecord(value)) return null;
  const keys = Object.keys(value);
  if (keys.length !== KEYS.length || !KEYS.every((k) => keys.includes(k)))
    return null;
  if (
    !member(PROOF, value.proof) ||
    !member(AUTHORIZATION, value.issuerAuthorization) ||
    !member(STATUS, value.status) ||
    !member(TRUST, value.issuerTrust) ||
    value.presenterIdentity !== "not_checked" ||
    value.claimAccuracy !== "not_checked" ||
    typeof value.policyId !== "string" ||
    value.policyId.length === 0 ||
    value.policyId.length > 200 ||
    typeof value.checkedAt !== "string" ||
    Number.isNaN(Date.parse(value.checkedAt)) ||
    !Array.isArray(value.issues) ||
    value.issues.length > 64
  )
    return null;
  const issues: Issue[] = [];
  for (const issue of value.issues) {
    if (
      !isRecord(issue) ||
      typeof issue.code !== "string" ||
      !/^[A-Z][A-Z0-9_]{1,63}$/.test(issue.code) ||
      typeof issue.message !== "string"
    )
      return null;
    issues.push({
      code: issue.code,
      message: sanitizeText(issue.message, 300),
    });
  }
  return {
    proof: value.proof,
    issuerAuthorization: value.issuerAuthorization,
    status: value.status,
    issuerTrust: value.issuerTrust,
    presenterIdentity: "not_checked",
    claimAccuracy: "not_checked",
    issues,
    policyId: sanitizeText(value.policyId, 200),
    checkedAt: value.checkedAt,
  };
}

/** Fixed, sanitized error codes the browser can receive. No upstream text is ever relayed. */
export const ERROR_CODES = [
  "ORIGIN_NOT_ALLOWED",
  "UNAUTHENTICATED",
  "UNSUPPORTED_MEDIA_TYPE",
  "PAYLOAD_TOO_LARGE",
  "INVALID_REQUEST",
  "REQUEST_TIMEOUT",
  "CREDENTIAL_REJECTED",
  "RATE_LIMITED",
  "SERVICE_BUSY",
  "SERVICE_UNAVAILABLE",
  "SERVICE_MISCONFIGURED",
  "TIMEOUT",
  "UNEXPECTED_RESPONSE",
  "INTERNAL_ERROR",
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];
