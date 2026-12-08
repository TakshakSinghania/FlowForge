import { useUi } from "@/store/ui";

/** API origin. Empty in development (Vite proxies /api), set to the API URL in production builds. */
export const API_URL = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/+$/, "") ?? "";

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string,
    readonly details?: unknown,
    readonly requestId?: string,
  ) {
    super(message);
  }
}

type Query = Record<string, string | number | boolean | undefined | null | string[]>;

/** Fetch wrapper: cookie session, current project header, `{data, meta}` envelope, typed errors. */
export async function api<T = unknown>(
  path: string,
  opts: { method?: string; body?: unknown; query?: Query; project?: boolean } = {},
): Promise<{ data: T; meta?: Record<string, unknown>; status: number }> {
  const url = new URL(`${API_URL}/api/v1${path}`, window.location.origin);
  for (const [k, v] of Object.entries(opts.query ?? {}))
    if (v !== undefined && v !== null && v !== "" && !(Array.isArray(v) && !v.length)) url.searchParams.set(k, Array.isArray(v) ? v.join(",") : String(v));
  const projectId = useUi.getState().projectId;
  const headers: Record<string, string> = { accept: "application/json" };
  if (opts.body !== undefined) headers["content-type"] = "application/json";
  if (opts.project !== false && projectId) headers["x-project-id"] = projectId;
  let res: Response;
  try {
    res = await fetch(url, { method: opts.method ?? "GET", headers, body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined, credentials: "include" });
  } catch {
    throw new ApiError("Cannot reach the FlowForge API. Is it running?", 0, "NETWORK_ERROR");
  }
  if (res.status === 204) return { data: undefined as T, status: 204 };
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    const e = body?.error;
    throw new ApiError(e?.message ?? `Request failed (${res.status})`, res.status, e?.code ?? "HTTP_ERROR", e?.details, e?.requestId);
  }
  return { ...body, status: res.status };
}

export const get = <T>(path: string, query?: Query) => api<T>(path, { query }).then((r) => r.data);
export const post = <T>(path: string, body?: unknown) => api<T>(path, { method: "POST", body: body ?? {} }).then((r) => r.data);
export const patch = <T>(path: string, body: unknown) => api<T>(path, { method: "PATCH", body }).then((r) => r.data);
export const del = (path: string) => api(path, { method: "DELETE" }).then(() => undefined);

/** Human message for an error, including field-level validation details. */
export function errorMessage(err: unknown): string {
  if (err instanceof ApiError) {
    if (Array.isArray(err.details) && err.details.length)
      return err.details.map((d: { path?: string; message?: string }) => (d.path ? `${d.path}: ${d.message}` : d.message)).join("; ");
    return err.message;
  }
  return err instanceof Error ? err.message : "Something went wrong";
}
