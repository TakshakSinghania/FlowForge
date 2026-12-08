export interface ClientOptions {
  /** Project API key (ff_live_...). Defaults to process.env.FLOWFORGE_API_KEY. */
  apiKey?: string;
  /** API origin, e.g. http://localhost:4000. Defaults to process.env.FLOWFORGE_URL. */
  baseURL?: string;
  /** Per-request timeout. Default 10s. */
  timeoutMs?: number;
  /** Retries for network errors, 429 and 5xx on safe requests. Default 2. */
  maxRetries?: number;
  fetch?: typeof fetch;
}

/** Error returned by the API (or a transport failure), with the server's error code and request id. */
export class FlowForgeError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string,
    readonly details?: unknown,
    readonly requestId?: string,
  ) {
    super(message);
    this.name = "FlowForgeError";
  }
}

type Query = Record<string, string | number | boolean | string[] | undefined>;

export class HttpClient {
  private readonly apiKey: string;
  private readonly baseURL: string;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly fetchImpl: typeof fetch;

  constructor(opts: ClientOptions = {}) {
    const env = typeof process !== "undefined" ? process.env : {};
    const apiKey = opts.apiKey ?? env.FLOWFORGE_API_KEY;
    if (!apiKey) throw new Error("FlowForge: apiKey is required (or set FLOWFORGE_API_KEY)");
    this.apiKey = apiKey;
    this.baseURL = (opts.baseURL ?? env.FLOWFORGE_URL ?? "http://localhost:4000").replace(/\/+$/, "");
    this.timeoutMs = opts.timeoutMs ?? 10_000;
    this.maxRetries = opts.maxRetries ?? 2;
    this.fetchImpl = opts.fetch ?? globalThis.fetch;
  }

  /**
   * Sends a request. Safe to retry: GET, and POST carrying an idempotency key (the server dedupes).
   * Returns the full envelope `{ data, meta }`.
   */
  async request<T>(
    method: "GET" | "POST" | "PATCH" | "DELETE",
    path: string,
    opts: { body?: unknown; query?: Query; idempotencyKey?: string; retry?: boolean } = {},
  ): Promise<{ data: T; meta?: Record<string, unknown>; headers: Headers }> {
    const url = new URL(`${this.baseURL}/api/v1${path}`);
    for (const [k, v] of Object.entries(opts.query ?? {}))
      if (v !== undefined) url.searchParams.set(k, Array.isArray(v) ? v.join(",") : String(v));
    const retryable = opts.retry ?? (method === "GET" || !!opts.idempotencyKey);
    for (let attempt = 0; ; attempt++) {
      let res: Response;
      try {
        res = await this.fetchImpl(url, {
          method,
          headers: {
            authorization: `Bearer ${this.apiKey}`,
            accept: "application/json",
            ...(opts.body !== undefined ? { "content-type": "application/json" } : {}),
            ...(opts.idempotencyKey ? { "idempotency-key": opts.idempotencyKey } : {}),
          },
          body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
          signal: AbortSignal.timeout(this.timeoutMs),
        });
      } catch (err) {
        const timeout = (err as Error).name === "TimeoutError";
        if (retryable && attempt < this.maxRetries) {
          await sleep(backoff(attempt));
          continue;
        }
        throw new FlowForgeError(timeout ? `Request timed out after ${this.timeoutMs}ms` : `Network error: ${(err as Error).message}`, 0, timeout ? "TIMEOUT" : "NETWORK_ERROR");
      }
      if ((res.status === 429 || res.status >= 500) && retryable && attempt < this.maxRetries) {
        const after = Number(res.headers.get("retry-after"));
        await sleep(Number.isFinite(after) && after > 0 ? Math.min(after * 1000, 30_000) : backoff(attempt));
        continue;
      }
      if (res.status === 204) return { data: undefined as T, headers: res.headers };
      const body = (await res.json().catch(() => null)) as { data?: T; meta?: Record<string, unknown>; error?: { code: string; message: string; details?: unknown; requestId?: string } } | null;
      if (!res.ok) {
        const e = body?.error;
        throw new FlowForgeError(e?.message ?? `HTTP ${res.status}`, res.status, e?.code ?? "HTTP_ERROR", e?.details, e?.requestId ?? res.headers.get("x-request-id") ?? undefined);
      }
      return { data: body?.data as T, meta: body?.meta, headers: res.headers };
    }
  }
}

const backoff = (attempt: number) => Math.min(250 * 2 ** attempt, 4_000) * (0.5 + Math.random() / 2);
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
