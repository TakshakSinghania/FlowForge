/** Thrown by handlers when retrying cannot help (bad input, permanent upstream rejection). */
export class NonRetryableError extends Error {
  readonly retryable = false;
  constructor(
    message: string,
    readonly code = "NON_RETRYABLE",
  ) {
    super(message);
    this.name = "NonRetryableError";
  }
}

export class JobTimeoutError extends Error {
  readonly code = "TIMEOUT";
  constructor(ms: number) {
    super(`Attempt exceeded its ${ms}ms timeout`);
    this.name = "JobTimeoutError";
  }
}

/** Domain error surfaced to API clients with an HTTP status. */
export class AppError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
  }
}

export const notFound = (what: string) => new AppError(404, "NOT_FOUND", `${what} not found`);
export const conflict = (message: string, details?: unknown) => new AppError(409, "INVALID_STATE", message, details);

export interface SerializedError {
  code: string;
  message: string;
  stack?: string;
  retryable: boolean;
}

export function serializeError(err: unknown): SerializedError {
  const e = err instanceof Error ? err : new Error(String(err));
  const code = (e as { code?: unknown }).code;
  return {
    code: typeof code === "string" ? code : e.name === "Error" ? "HANDLER_ERROR" : e.name,
    message: e.message.slice(0, 2000),
    stack: e.stack?.split("\n").slice(0, 12).join("\n"),
    retryable: (e as { retryable?: boolean }).retryable !== false,
  };
}
