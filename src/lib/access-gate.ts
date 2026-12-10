// Interpretation of the optional access gate setting. The gate fails CLOSED: a value that is set
// but not a valid lowercase SHA-256 hex digest must never be treated as "no gate".
export type AccessGate =
  | { readonly mode: "off" }
  | { readonly mode: "on"; readonly sha256: string }
  | { readonly mode: "invalid" };

export function parseAccessGate(value: string | undefined): AccessGate {
  if (value === undefined || value === "") return { mode: "off" };
  if (/^[a-f0-9]{64}$/.test(value)) return { mode: "on", sha256: value };
  return { mode: "invalid" };
}
