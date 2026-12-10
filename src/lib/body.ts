// Reads at most `limit` bytes from a stream, aborting as soon as the limit is crossed, the total
// ingestion deadline elapses, or the caller's signal is aborted. Every blocked `read()` is raced
// against the deadline and the signal, so a client that stalls mid-body cannot hold a slot.
export class BodyTooLargeError extends Error {}
export class BodyUnreadableError extends Error {}
export class BodyTimeoutError extends Error {}

export const DEFAULT_BODY_DEADLINE_MS = 10_000;

export async function readBounded(
  body: ReadableStream<Uint8Array> | null,
  declaredLength: string | null,
  limit: number,
  signal?: AbortSignal,
  deadlineMs: number = DEFAULT_BODY_DEADLINE_MS,
): Promise<string> {
  if (declaredLength !== null) {
    if (!/^\d{1,12}$/.test(declaredLength)) throw new BodyUnreadableError();
    if (Number(declaredLength) > limit) throw new BodyTooLargeError();
  }
  if (!body) throw new BodyUnreadableError();
  if (signal?.aborted) throw new BodyUnreadableError();

  const reader = body.getReader();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onAbort: (() => void) | undefined;
  // Settles (by rejecting) when the deadline passes or the caller aborts.
  const interrupted = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new BodyTimeoutError()), deadlineMs);
    if (signal) {
      onAbort = () => reject(new BodyUnreadableError());
      signal.addEventListener("abort", onAbort, { once: true });
    }
  });
  interrupted.catch(() => {}); // never an unhandled rejection when the read wins

  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await Promise.race([reader.read(), interrupted]);
      if (done) break;
      size += value.byteLength;
      if (size > limit) throw new BodyTooLargeError();
      chunks.push(value);
    }
  } catch (error) {
    // Do not await: cancelling a stalled source may itself never settle.
    reader.cancel().catch(() => {});
    if (error instanceof BodyTooLargeError || error instanceof BodyTimeoutError)
      throw error;
    throw new BodyUnreadableError();
  } finally {
    clearTimeout(timer);
    if (signal && onAbort) signal.removeEventListener("abort", onAbort);
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(
      Buffer.concat(chunks),
    );
  } catch {
    throw new BodyUnreadableError();
  }
}
