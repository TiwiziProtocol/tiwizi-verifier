// All user-visible strings live in a locale catalogue so Arabic (right-to-left) and French can be
// added without touching components. Only English ships in v0.1. Status wording is deliberately
// precise: no string anywhere claims identity, contribution truth or an overall "verified" state.
export const en = {
  meta: {
    title: "Credential verifier · Tiwizi Protocol",
    description:
      "Check a Tiwizi Protocol credential against the issuer, key and status rules configured by this verifier.",
  },
  brand: {
    name: "Tiwizi Protocol",
    amazigh: "ⵜⵉⵡⵉⵣⵉ",
    product: "Web Verifier",
  },
  theme: {
    label: "Appearance",
    system: "System",
    light: "Light",
    dark: "Dark",
  },
  intro: {
    heading: "Credential verifier",
    body: "Check a credential's cryptographic proof, issuer authorization, revocation status and issuer trust. Each check is reported separately.",
  },
  processing: {
    heading: "How your credential is processed",
    body: "When you select Verify, the credential is sent to this site's server, which forwards it to the verifier configured by this deployment's operator. This site does not store the credential, put it in the address, or send it to anyone else. The operator of the verifier decides how that service handles requests.",
  },
  input: {
    method: "How do you want to provide the credential?",
    upload: "Upload a file",
    paste: "Paste JSON",
    fileLabel: "Credential file (.json or .jsonld, up to 64 KiB)",
    fileHint:
      "The file is read in your browser and is not uploaded until you select Verify.",
    pasteLabel: "Credential JSON",
    pasteHint: "Paste one credential as JSON. Up to 64 KiB.",
    selected: "Selected file:",
    verify: "Verify credential",
    verifying: "Verifying…",
    cancel: "Cancel",
    clear: "Clear and start over",
  },
  problems: {
    EMPTY: "Provide a credential first.",
    TOO_LARGE: "This is larger than the 64 KiB credential limit.",
    NOT_JSON: "This is not valid JSON.",
    NOT_OBJECT: "A credential must be a single JSON object.",
    TOO_DEEP: "This JSON is nested too deeply to be a credential.",
    MISSING_CONTEXT: "Missing a non-empty @context list.",
    MISSING_TYPE: "The type must include VerifiableCredential.",
    MISSING_ISSUER: "Missing an issuer.",
    MISSING_SUBJECT: "Missing a credentialSubject object.",
    BAD_FILE_TYPE: "Choose a .json or .jsonld file.",
    UNREADABLE_FILE: "That file could not be read.",
  },
  errors: {
    heading: "No verification result",
    note: "The request was not processed, so nothing below should be read as a verification outcome.",
    ORIGIN_NOT_ALLOWED:
      "This request was refused because it did not come from this site.",
    UNAUTHENTICATED:
      "This verifier requires sign-in. Ask the operator for access.",
    UNSUPPORTED_MEDIA_TYPE: "The request could not be understood.",
    PAYLOAD_TOO_LARGE:
      "The credential is larger than the verifier accepts (64 KiB).",
    INVALID_REQUEST: "The request could not be understood.",
    REQUEST_TIMEOUT:
      "The request was not received in time. Nothing was checked. Try again.",
    CREDENTIAL_REJECTED:
      "The verifier did not accept this input as a credential.",
    RATE_LIMITED: "Too many requests. Wait a moment and try again.",
    SERVICE_BUSY: "The verifier is busy. Try again shortly.",
    SERVICE_UNAVAILABLE:
      "The verifier is currently unavailable. Nothing was checked. Try again later.",
    SERVICE_MISCONFIGURED:
      "This deployment is not configured correctly. Contact its operator.",
    TIMEOUT: "The verifier took too long to respond. Nothing was checked.",
    UNEXPECTED_RESPONSE:
      "The verifier returned a response this application does not recognize. It was discarded.",
    INTERNAL_ERROR: "Something went wrong on the server. Nothing was checked.",
    NETWORK:
      "This page could not reach its server. Check your connection and try again.",
    CANCELLED: "Verification was cancelled. Nothing was checked.",
    retryAfter: "You can retry in about {seconds} seconds.",
    reference: "Reference:",
  },
  result: {
    heading: "Verification result",
    checkedAt: "Checked",
    policy: "Verifier policy",
    submitted: "Credential as submitted (not yet trustworthy by itself)",
    submittedId: "Credential ID",
    submittedIssuer: "Issuer claimed",
    notAvailable: "not present",
    limits:
      "These results describe cryptographic, issuer-key and status checks only. They do not confirm who is presenting the credential, and they do not confirm that the described contribution is accurate.",
    issuesHeading: "Verification issues",
    noIssues: "The verifier reported no issues.",
    verifyAgain: "Verify again",
    outcomes: "Outcomes",
  },
  checks: {
    proof: "Cryptographic proof",
    issuerAuthorization: "Issuer authorization",
    status: "Credential status",
    issuerTrust: "Issuer trust under this policy",
    presenterIdentity: "Presenter identity",
    claimAccuracy: "Contribution accuracy",
  },
  states: {
    valid: "Valid",
    invalid: "Invalid",
    unknown: "Unknown",
    not_checked: "Not checked",
    active: "Active",
    revoked: "Revoked",
    trusted: "Trusted",
    untrusted: "Untrusted",
  },
  explain: {
    proof: {
      valid:
        "The proof matches the credential contents and the issuer key the verifier resolved.",
      invalid: "The proof does not match the credential.",
      unknown:
        "The proof could not be confirmed. The credential may have been altered, or the issuer's key could not be resolved.",
      not_checked: "The proof was not checked.",
    },
    issuerAuthorization: {
      valid:
        "The signing key is authorized by the issuer's controller document and is active in this verifier's trusted key history.",
      invalid:
        "The signing key is not authorized for this issuer, or is not active in the trusted key history.",
      unknown: "Authorization of the signing key could not be established.",
      not_checked: "Authorization was not checked.",
    },
    status: {
      active:
        "Not revoked in the issuer's signed status list, as retrieved and checked by the verifier.",
      revoked: "The issuer has revoked this credential.",
      unknown:
        "Status could not be established. This is never treated as active.",
    },
    issuerTrust: {
      trusted:
        "The issuer is on this verifier's authorized-issuer list. That is all this means.",
      untrusted:
        "The issuer is not on this verifier's authorized-issuer list. No network checks were made on its behalf.",
    },
    presenterIdentity: {
      not_checked:
        "This verifier does not check who presents the credential or whether they are the subject.",
    },
    claimAccuracy: {
      not_checked:
        "This verifier does not check whether the contribution described in the credential is accurate.",
    },
  },
  issues: {
    PROOF_INVALID: "The signature does not verify for this credential.",
    KEY_NOT_ACTIVE: "The signing key is not active in the trusted key history.",
    ISSUER_NOT_TRUSTED:
      "The issuer is not authorized by this verifier's policy.",
    STATUS_STALE:
      "The issuer's status list is out of date, so status could not be confirmed.",
    STATUS_ROLLBACK:
      "The issuer's status list is older than one this verifier has already seen. It was rejected.",
    STATUS_RESOLUTION_FAILED:
      "The issuer's status list could not be retrieved or validated.",
    HTTP_STATUS_DENIED:
      "The issuer's server returned an unacceptable response.",
    RESOLUTION_DENIED:
      "A required address is outside what this verifier's policy permits.",
    TLS_VALIDATION_FAILED:
      "A secure connection to the issuer could not be validated.",
    CONNECTION_FAILED: "The issuer's server could not be reached.",
    DNS_RESOLUTION_FAILED: "The issuer's address could not be resolved.",
    CONNECT_TIMEOUT: "Connecting to the issuer timed out.",
    RESPONSE_TIMEOUT: "The issuer's server did not respond in time.",
    CONTEXT_NOT_PINNED:
      "The credential uses a context this verifier does not accept.",
    CREDENTIAL_INVALID: "The credential is not structurally valid.",
    unlisted:
      "The verifier reported an issue code this application has no description for.",
  },
  footer: {
    version:
      "Web Verifier v0.1 · experimental Developer Preview · synthetic data only",
    scope: "No identity, legal or production-readiness claim is made.",
  },
} as const;

export type Messages = typeof en;
