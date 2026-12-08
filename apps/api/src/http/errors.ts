import type { ErrorRequestHandler, RequestHandler } from "express";
import { z } from "zod";
import { AppError } from "@flowforge/core";
import { Prisma } from "@flowforge/db";

/** Parses untrusted input; throws a 422 with field-level details on failure. */
export function parse<S extends z.ZodType>(schema: S, data: unknown): z.output<S> {
  const r = schema.safeParse(data);
  if (r.success) return r.data;
  throw new AppError(
    422,
    "VALIDATION_FAILED",
    "Request validation failed",
    r.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
  );
}

export const notFoundRoute: RequestHandler = (req, _res, next) =>
  next(new AppError(404, "ROUTE_NOT_FOUND", `No route for ${req.method} ${req.path}`));

/** Central error handler: stable error codes, no internals leaked, everything logged with the request id. */
export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  let status = 500;
  let body: { code: string; message: string; details?: unknown } = { code: "INTERNAL", message: "Internal server error" };
  if (err instanceof AppError) {
    status = err.status;
    body = { code: err.code, message: err.message, details: err.details };
  } else if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2025") {
    status = 404;
    body = { code: "NOT_FOUND", message: "Resource not found" };
  } else if (err?.type === "entity.too.large") {
    status = 413;
    body = { code: "PAYLOAD_TOO_LARGE", message: "Request body exceeds the size limit" };
  } else if (err?.type === "entity.parse.failed") {
    status = 400;
    body = { code: "INVALID_JSON", message: "Request body is not valid JSON" };
  }
  if (status >= 500) req.log?.error({ err }, "unhandled error");
  res.status(status).json({ error: { ...body, requestId: req.id } });
};
