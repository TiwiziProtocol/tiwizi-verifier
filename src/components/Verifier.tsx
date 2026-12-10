"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import {
  MAX_CREDENTIAL_BYTES,
  checkCredentialText,
  describeSubmitted,
  isRecord,
  utf8Length,
  type CredentialProblem,
} from "@/lib/credential";
import {
  ERROR_CODES,
  parseVerificationResult,
  type ErrorCode,
  type VerificationResult,
} from "@/lib/result";
import { format, type Messages } from "@/i18n";
import { ResultView } from "./ResultView";

type InputMode = "file" | "paste";
type Theme = "system" | "light" | "dark";
type Problem = CredentialProblem | "BAD_FILE_TYPE" | "UNREADABLE_FILE";

interface Failure {
  code: ErrorCode | "NETWORK" | "CANCELLED";
  requestId?: string;
  retryAfter?: number;
}
interface Completed {
  result: VerificationResult;
  submitted: { id: string | null; issuer: string | null };
}

// Nothing here is ever written to storage, cookies or the URL: credential text lives only in this
// component's memory and is dropped by "Clear and start over".
export function Verifier({ messages: m }: { messages: Messages }) {
  const uid = useId();
  const [mode, setMode] = useState<InputMode>("file");
  const [text, setText] = useState("");
  const [fileName, setFileName] = useState<string | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [completed, setCompleted] = useState<Completed | null>(null);
  const [theme, setTheme] = useState<Theme>("system");
  const [fileKey, setFileKey] = useState(0);
  const controller = useRef<AbortController | null>(null);
  const cancelled = useRef(false);
  const resultRef = useRef<HTMLElement | null>(null);
  const failureRef = useRef<HTMLDivElement | null>(null);
  const problemRef = useRef<HTMLParagraphElement | null>(null);

  useEffect(() => {
    document.documentElement.dataset.theme = theme === "system" ? "" : theme;
  }, [theme]);

  useEffect(() => {
    if (completed) resultRef.current?.focus();
  }, [completed]);
  useEffect(() => {
    if (failure) failureRef.current?.focus();
  }, [failure]);
  useEffect(() => {
    if (problem) problemRef.current?.focus();
  }, [problem]);

  const reset = useCallback(() => {
    cancelled.current = true;
    controller.current?.abort();
    setText("");
    setFileName(null);
    setProblem(null);
    setFailure(null);
    setCompleted(null);
    setBusy(false);
    setFileKey((k) => k + 1);
  }, []);

  const onFile = useCallback(async (file: File | undefined) => {
    setProblem(null);
    setFailure(null);
    setCompleted(null);
    if (!file) {
      setText("");
      setFileName(null);
      return;
    }
    setFileName(
      file.name.length > 120 ? `${file.name.slice(0, 120)}…` : file.name,
    );
    if (!/\.(json|jsonld)$/i.test(file.name)) {
      setText("");
      setProblem("BAD_FILE_TYPE");
      return;
    }
    // Reject before reading: a huge file never enters memory.
    if (file.size > MAX_CREDENTIAL_BYTES * 2) {
      setText("");
      setProblem("TOO_LARGE");
      return;
    }
    try {
      const content = await file.text();
      setText(content);
      const check = checkCredentialText(content);
      if (!check.ok) setProblem(check.problem);
    } catch {
      setText("");
      setProblem("UNREADABLE_FILE");
    }
  }, []);

  const verify = useCallback(async () => {
    setFailure(null);
    setCompleted(null);
    const check = checkCredentialText(text);
    if (!check.ok) {
      setProblem(check.problem);
      return;
    }
    setProblem(null);
    setBusy(true);
    const abort = new AbortController();
    controller.current = abort;
    cancelled.current = false;
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      abort.abort();
    }, 35_000);
    try {
      const response = await fetch("/api/verify", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ credential: check.credential }),
        cache: "no-store",
        credentials: "same-origin",
        referrerPolicy: "no-referrer",
        signal: abort.signal,
      });
      let body: unknown = null;
      try {
        body = await response.json();
      } catch {
        body = null;
      }
      // HTTP 200 alone is not a verification outcome: the body must be a complete, well-formed
      // result. Anything else is shown as "no result".
      const result =
        response.status === 200 && isRecord(body)
          ? parseVerificationResult(body.result)
          : null;
      if (result) {
        setCompleted({
          result,
          submitted: describeSubmitted(check.credential),
        });
        return;
      }
      const error = isRecord(body) && isRecord(body.error) ? body.error : null;
      const code =
        error &&
        typeof error.code === "string" &&
        (ERROR_CODES as readonly string[]).includes(error.code)
          ? (error.code as ErrorCode)
          : response.status === 401
            ? "UNAUTHENTICATED"
            : response.status === 408
              ? "REQUEST_TIMEOUT"
              : response.status === 200
                ? "UNEXPECTED_RESPONSE"
                : "SERVICE_UNAVAILABLE";
      const retry = Number(response.headers.get("retry-after"));
      setFailure({
        code,
        ...(error &&
        typeof error.requestId === "string" &&
        /^[\w-]{8,64}$/.test(error.requestId)
          ? { requestId: error.requestId }
          : {}),
        ...(Number.isInteger(retry) && retry > 0 && retry < 3600
          ? { retryAfter: retry }
          : {}),
      });
    } catch {
      setFailure({
        code: cancelled.current
          ? "CANCELLED"
          : timedOut
            ? "TIMEOUT"
            : "NETWORK",
      });
    } finally {
      clearTimeout(timer);
      setBusy(false);
    }
  }, [text]);

  const cancel = () => {
    cancelled.current = true;
    controller.current?.abort();
  };
  const hasInput = text.trim() !== "";
  const pasteBytes = mode === "paste" ? utf8Length(text) : 0;

  return (
    <>
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <header className="site-header">
        <div className="wrap header-row">
          <p className="wordmark">
            <span className="wordmark-name">{m.brand.name}</span>
            <span className="wordmark-amazigh" lang="zgh" translate="no">
              {m.brand.amazigh}
            </span>
            <span className="wordmark-product">{m.brand.product}</span>
          </p>
          <div role="group" aria-label={m.theme.label} className="segmented">
            {(["system", "light", "dark"] as const).map((value) => (
              <button
                key={value}
                type="button"
                aria-pressed={theme === value}
                onClick={() => setTheme(value)}
              >
                {m.theme[value]}
              </button>
            ))}
          </div>
        </div>
      </header>

      <main id="main" className="wrap" tabIndex={-1}>
        <h1>{m.intro.heading}</h1>
        <p className="lede">{m.intro.body}</p>

        <section className="notice" aria-labelledby={`${uid}-processing`}>
          <h2 id={`${uid}-processing`}>{m.processing.heading}</h2>
          <p>{m.processing.body}</p>
        </section>

        <form
          className="panel"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            if (!busy) void verify();
          }}
        >
          <fieldset className="choice">
            <legend>{m.input.method}</legend>
            <label>
              <input
                type="radio"
                name={`${uid}-mode`}
                checked={mode === "file"}
                onChange={() => {
                  setMode("file");
                  reset();
                }}
              />
              {m.input.upload}
            </label>
            <label>
              <input
                type="radio"
                name={`${uid}-mode`}
                checked={mode === "paste"}
                onChange={() => {
                  setMode("paste");
                  reset();
                }}
              />
              {m.input.paste}
            </label>
          </fieldset>

          {mode === "file" ? (
            <div className="field">
              <label htmlFor={`${uid}-file`}>{m.input.fileLabel}</label>
              <input
                key={fileKey}
                id={`${uid}-file`}
                type="file"
                accept=".json,.jsonld,application/json,application/ld+json"
                aria-describedby={`${uid}-file-hint`}
                onChange={(event) => void onFile(event.target.files?.[0])}
              />
              <p id={`${uid}-file-hint`} className="hint">
                {m.input.fileHint}
              </p>
              {fileName ? (
                <p className="hint">
                  {m.input.selected} <span className="mono">{fileName}</span>
                </p>
              ) : null}
            </div>
          ) : (
            <div className="field">
              <label htmlFor={`${uid}-text`}>{m.input.pasteLabel}</label>
              <textarea
                id={`${uid}-text`}
                rows={10}
                spellCheck={false}
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="off"
                value={text}
                aria-describedby={`${uid}-text-hint`}
                aria-invalid={problem ? true : undefined}
                onChange={(event) => {
                  setText(event.target.value);
                  setProblem(null);
                  setFailure(null);
                  setCompleted(null);
                }}
              />
              <p id={`${uid}-text-hint`} className="hint">
                {m.input.pasteHint}{" "}
                {pasteBytes > 0 ? (
                  <span className="mono">
                    {pasteBytes.toLocaleString("en")} /{" "}
                    {MAX_CREDENTIAL_BYTES.toLocaleString("en")} bytes
                  </span>
                ) : null}
              </p>
            </div>
          )}

          {problem ? (
            <p
              ref={problemRef}
              tabIndex={-1}
              role="alert"
              className="problem"
              data-testid="problem"
            >
              {m.problems[problem]}
            </p>
          ) : null}

          <div className="actions">
            <button
              type="submit"
              className="primary"
              disabled={busy || !hasInput}
            >
              {busy ? m.input.verifying : m.input.verify}
            </button>
            {busy ? (
              <button type="button" onClick={cancel}>
                {m.input.cancel}
              </button>
            ) : null}
            <button type="button" onClick={reset}>
              {m.input.clear}
            </button>
          </div>
        </form>

        <div aria-live="polite" className="status-line">
          {busy ? m.input.verifying : ""}
        </div>

        {failure ? (
          <div
            ref={failureRef}
            tabIndex={-1}
            role="alert"
            className="error-panel"
            data-testid="failure"
            data-code={failure.code}
          >
            <h2>{m.errors.heading}</h2>
            <p>{m.errors[failure.code]}</p>
            {failure.retryAfter ? (
              <p>
                {format(m.errors.retryAfter, { seconds: failure.retryAfter })}
              </p>
            ) : null}
            <p className="hint">{m.errors.note}</p>
            {failure.requestId ? (
              <p className="hint">
                {m.errors.reference}{" "}
                <span className="mono">{failure.requestId}</span>
              </p>
            ) : null}
          </div>
        ) : null}

        {completed ? (
          <ResultView
            ref={resultRef}
            messages={m}
            result={completed.result}
            submitted={completed.submitted}
            onAgain={() => void verify()}
            busy={busy}
          />
        ) : null}
      </main>

      <footer className="site-footer">
        <div className="wrap">
          <p>{m.footer.version}</p>
          <p>{m.footer.scope}</p>
        </div>
      </footer>
    </>
  );
}
