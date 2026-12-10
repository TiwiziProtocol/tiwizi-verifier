import { forwardRef } from "react";
import type { Messages } from "@/i18n";
import type { VerificationResult } from "@/lib/result";

type Tone = "good" | "bad" | "neutral";

const TONE: Record<string, Tone> = {
  valid: "good",
  active: "good",
  trusted: "good",
  invalid: "bad",
  revoked: "bad",
  untrusted: "bad",
  unknown: "neutral",
  not_checked: "neutral",
};
// Non-colour cues, so state never depends on colour alone.
const MARK: Record<Tone, string> = { good: "✓", bad: "✕", neutral: "–" };

type Row = {
  key: keyof Messages["checks"];
  state: string;
  explanation: string;
};

function rows(m: Messages, r: VerificationResult): Row[] {
  const e = m.explain;
  return [
    { key: "proof", state: r.proof, explanation: e.proof[r.proof] },
    {
      key: "issuerAuthorization",
      state: r.issuerAuthorization,
      explanation: e.issuerAuthorization[r.issuerAuthorization],
    },
    { key: "status", state: r.status, explanation: e.status[r.status] },
    {
      key: "issuerTrust",
      state: r.issuerTrust,
      explanation: e.issuerTrust[r.issuerTrust],
    },
    {
      key: "presenterIdentity",
      state: r.presenterIdentity,
      explanation: e.presenterIdentity.not_checked,
    },
    {
      key: "claimAccuracy",
      state: r.claimAccuracy,
      explanation: e.claimAccuracy.not_checked,
    },
  ];
}

interface Props {
  messages: Messages;
  result: VerificationResult;
  submitted: { id: string | null; issuer: string | null };
  onAgain: () => void;
  busy: boolean;
}

export const ResultView = forwardRef<HTMLElement, Props>(function ResultView(
  { messages: m, result, submitted, onAgain, busy },
  ref,
) {
  const checkedAt = new Date(result.checkedAt);
  return (
    <section
      ref={ref}
      tabIndex={-1}
      className="result"
      aria-labelledby="result-heading"
      data-testid="result"
    >
      <h2 id="result-heading">{m.result.heading}</h2>
      <p className="hint">
        {m.result.checkedAt}{" "}
        <time dateTime={result.checkedAt}>
          {checkedAt
            .toISOString()
            .replace("T", " ")
            .replace(/\.\d+Z$/, " UTC")}
        </time>
        {" · "}
        {m.result.policy} <span className="mono">{result.policyId}</span>
      </p>

      <h3 className="visually-hidden">{m.result.outcomes}</h3>
      <ul className="outcomes">
        {rows(m, result).map((row) => {
          const tone = TONE[row.state] ?? "neutral";
          const label = m.states[row.state as keyof Messages["states"]];
          return (
            <li
              key={String(row.key)}
              className="outcome"
              data-check={row.key}
              data-state={row.state}
            >
              <p className="outcome-name">{m.checks[row.key]}</p>
              <p className={`state state-${tone}`}>
                <span aria-hidden="true" className="mark">
                  {MARK[tone]}
                </span>
                <span className="state-text">{label}</span>
              </p>
              <p className="outcome-text">{row.explanation}</p>
            </li>
          );
        })}
      </ul>

      <h3>{m.result.issuesHeading}</h3>
      {result.issues.length === 0 ? (
        <p data-testid="no-issues">{m.result.noIssues}</p>
      ) : (
        <ul className="issues" data-testid="issues">
          {result.issues.map((issue, index) => (
            <li key={`${issue.code}-${index}`} data-code={issue.code}>
              <span className="mono">{issue.code}</span>
              {" — "}
              {m.issues[issue.code as keyof typeof m.issues] ??
                m.issues.unlisted}
            </li>
          ))}
        </ul>
      )}

      <p className="limits">{m.result.limits}</p>

      <details className="submitted">
        <summary>{m.result.submitted}</summary>
        <dl>
          <dt>{m.result.submittedId}</dt>
          <dd className="mono">{submitted.id ?? m.result.notAvailable}</dd>
          <dt>{m.result.submittedIssuer}</dt>
          <dd className="mono">{submitted.issuer ?? m.result.notAvailable}</dd>
        </dl>
      </details>

      <p>
        <button type="button" onClick={onAgain} disabled={busy}>
          {m.result.verifyAgain}
        </button>
      </p>
    </section>
  );
});
