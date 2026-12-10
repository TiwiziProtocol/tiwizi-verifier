import { ConfigError, getConfig } from "./config";
import { createRuntime, type VerifyRuntime } from "./verify-service";

let runtime: VerifyRuntime | undefined;
let configFailure: string | undefined;

/** Lazily-created process singleton; a configuration error is reported as a fixed code only. */
export function getRuntime(): VerifyRuntime | null {
  if (configFailure) return null;
  try {
    runtime ??= createRuntime(getConfig());
    return runtime;
  } catch (error) {
    configFailure = error instanceof ConfigError ? error.code : "CONFIG_ERROR";
    console.error(
      JSON.stringify({ event: "CONFIG_INVALID", code: configFailure }),
    );
    return null;
  }
}
