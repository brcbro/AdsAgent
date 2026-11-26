import type express from "express";

type Params = Record<string, string>;

/**
 * Express 4 does not catch rejected promises from route handlers: an async handler that throws
 * would leave the request hanging and raise an unhandled rejection. This forwards the error to
 * the JSON error middleware instead.
 */
export function asyncHandler(
  fn: (req: express.Request<Params>, res: express.Response, next: express.NextFunction) => unknown,
): express.RequestHandler<Params> {
  return (req, res, next) => {
    try {
      Promise.resolve(fn(req, res, next)).catch(next);
    } catch (err) {
      next(err);
    }
  };
}

function isZodError(err: unknown): err is { name: "ZodError"; issues: unknown[] } {
  return !!err && typeof err === "object" && (err as { name?: unknown }).name === "ZodError" && Array.isArray((err as { issues?: unknown }).issues);
}

/** Last middleware: every error becomes a JSON body (zod validation → 400 with the issues; client errors keep their status). */
export const jsonErrorHandler: express.ErrorRequestHandler = (err, req, res, next) => {
  if (res.headersSent) { next(err); return; }
  if (isZodError(err)) { res.status(400).json({ error: "Invalid request", details: err.issues }); return; }
  const status = Number((err as { status?: unknown; statusCode?: unknown })?.status ?? (err as { statusCode?: unknown })?.statusCode);
  if (Number.isInteger(status) && status >= 400 && status < 500) {
    res.status(status).json({ error: err instanceof Error ? err.message : String(err) });
    return;
  }
  console.error(`[dashboard] ${req.method} ${req.originalUrl} failed:`, err);
  res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
};

/**
 * Blocks GET requests that a browser sent on behalf of another site (an <img>, <a href> or fetch
 * from a foreign page). Used on GETs that spend API credits or run heavy work. Requests without
 * Sec-Fetch-Site (curl), same-origin ones and direct navigations ("none") pass.
 */
export const rejectCrossSite: express.RequestHandler = (req, res, next) => {
  const site = String(req.headers["sec-fetch-site"] ?? "").toLowerCase();
  if (site === "cross-site") { res.status(403).json({ error: "Forbidden: cross-site request" }); return; }
  next();
};
