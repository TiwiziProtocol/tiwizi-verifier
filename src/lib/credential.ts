// Credential intake validation shared by the browser (fast feedback) and the server (authority).
// This is deliberately *structural*: it decides whether the input is plausibly a credential
// worth sending to the verifier. It performs no cryptography and decides nothing about trust.

/** Same bound as the verifier API: a credential is at most 65,536 serialized bytes. */
export const MAX_CREDENTIAL_BYTES = 65_536;
/** Request envelope bound: the credential plus the `{"credential":…}` wrapper. */
export const MAX_REQUEST_BYTES = MAX_CREDENTIAL_BYTES + 1024;
const MAX_DEPTH = 32;

export type CredentialProblem =
  | "EMPTY"
  | "TOO_LARGE"
  | "NOT_JSON"
  | "NOT_OBJECT"
  | "TOO_DEEP"
  | "MISSING_CONTEXT"
  | "MISSING_TYPE"
  | "MISSING_ISSUER"
  | "MISSING_SUBJECT";

export type CredentialCheck =
  | { ok: true; credential: Record<string, unknown>; bytes: number }
  | { ok: false; problem: CredentialProblem };

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function depthWithin(value: unknown, limit: number): boolean {
  if (limit < 0) return false;
  if (Array.isArray(value))
    return value.every((v) => depthWithin(v, limit - 1));
  if (isRecord(value))
    return Object.values(value).every((v) => depthWithin(v, limit - 1));
  return true;
}

export function utf8Length(text: string): number {
  return new TextEncoder().encode(text).length;
}

/** Validates already-parsed JSON. */
export function checkCredentialObject(parsed: unknown): CredentialCheck {
  if (!isRecord(parsed)) return { ok: false, problem: "NOT_OBJECT" };
  if (!depthWithin(parsed, MAX_DEPTH))
    return { ok: false, problem: "TOO_DEEP" };
  const bytes = utf8Length(JSON.stringify(parsed));
  if (bytes > MAX_CREDENTIAL_BYTES) return { ok: false, problem: "TOO_LARGE" };
  const context = parsed["@context"];
  if (!Array.isArray(context) || context.length === 0)
    return { ok: false, problem: "MISSING_CONTEXT" };
  const type = parsed.type;
  const types = typeof type === "string" ? [type] : type;
  if (!Array.isArray(types) || !types.includes("VerifiableCredential"))
    return { ok: false, problem: "MISSING_TYPE" };
  const issuer = parsed.issuer;
  if (
    !(typeof issuer === "string" && issuer.length > 0) &&
    !(isRecord(issuer) && typeof issuer.id === "string" && issuer.id.length > 0)
  )
    return { ok: false, problem: "MISSING_ISSUER" };
  if (!isRecord(parsed.credentialSubject))
    return { ok: false, problem: "MISSING_SUBJECT" };
  return { ok: true, credential: parsed, bytes };
}

/** Validates raw text from a file or the paste box. */
export function checkCredentialText(text: string): CredentialCheck {
  // Strip one leading BOM, which some editors add to JSON files.
  const body = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  if (body.trim() === "") return { ok: false, problem: "EMPTY" };
  if (utf8Length(body) > MAX_CREDENTIAL_BYTES * 2)
    return { ok: false, problem: "TOO_LARGE" };
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return { ok: false, problem: "NOT_JSON" };
  }
  return checkCredentialObject(parsed);
}

/** Small, display-safe summary of what was submitted. Unverified: it is what the file claims. */
export function describeSubmitted(credential: Record<string, unknown>): {
  id: string | null;
  issuer: string | null;
} {
  const issuer = credential.issuer;
  return {
    id:
      typeof credential.id === "string"
        ? sanitizeText(credential.id, 200)
        : null,
    issuer:
      typeof issuer === "string"
        ? sanitizeText(issuer, 200)
        : isRecord(issuer) && typeof issuer.id === "string"
          ? sanitizeText(issuer.id, 200)
          : null,
  };
}

/** Removes control, bidi-override and zero-width characters and bounds the length. */
export function sanitizeText(value: string, max: number): string {
  const cleaned = value
    .replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩﻿]/g, "")
    .trim();
  return cleaned.length > max ? `${cleaned.slice(0, max)}…` : cleaned;
}
