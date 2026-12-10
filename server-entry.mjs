// Entry point for the standalone Next.js server.
// A container's PID 1 has no default signal action, so without handlers `docker stop` would wait
// for the timeout and then SIGKILL. The web verifier keeps no state to flush (no storage, no
// queues), so shutting down means exiting promptly; in-flight verifications are abandoned and the
// browser shows its "no result" state.
import http from "node:http";

// Request-receipt deadline enforced by Node itself. The route handler also enforces
// TIWIZI_WEB_BODY_DEADLINE_MS, but Next.js may buffer a request body before the handler runs, so a
// client that stalls mid-body would never reach it. `requestTimeout` bounds the time to receive the
// ENTIRE request (headers and body); Node answers 408 and closes the connection. The same value and
// bounds as the configuration setting apply; an invalid value falls back to the default here (the
// application separately refuses to serve and reports a configuration error).
const configured = process.env.TIWIZI_WEB_BODY_DEADLINE_MS;
const deadlineMs =
  configured &&
  /^\d{1,9}$/.test(configured) &&
  Number(configured) >= 500 &&
  Number(configured) <= 60_000
    ? Number(configured)
    : 10_000;
const createServer = http.createServer;
http.createServer = function patchedCreateServer(...args) {
  const hasOptions = typeof args[0] === "object" && args[0] !== null;
  const options = {
    ...(hasOptions ? args[0] : {}),
    requestTimeout: deadlineMs,
    headersTimeout: Math.min(deadlineMs, 60_000),
    // Expired timeouts are only noticed on this interval (Node default: 30 s).
    connectionsCheckingInterval: 250,
  };
  return createServer.call(
    this,
    options,
    ...(hasOptions ? args.slice(1) : args),
  );
};

let stopping = false;
for (const signal of ["SIGTERM", "SIGINT"]) {
  process.on(signal, () => {
    if (stopping) return;
    stopping = true;
    console.info(JSON.stringify({ event: "SHUTDOWN", signal }));
    process.exit(0);
  });
}
await import("./server.js");
