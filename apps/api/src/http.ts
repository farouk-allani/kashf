// Small Express helpers: every refusal is a JSON ErrorBody (a stable code and a plain sentence).
import type { ErrorBody, ErrorCode } from "@kashf/core";
import type { NextFunction, Request, RequestHandler, Response } from "express";

export function sendError(res: Response, status: number, error: ErrorCode, message: string): void {
  const body: ErrorBody = { error, message };
  res.status(status).json(body);
}

/** A thrown error or rejected promise reaches the error handler instead of hanging the request. */
export function route(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<void> | void,
): RequestHandler {
  return (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

/** The first message of a zod error, with its field: "to: from must be before to". */
export function firstIssue(issues: readonly { path: PropertyKey[]; message: string }[]): string {
  const i = issues[0];
  if (!i) return "invalid request";
  const field = i.path.map(String).join(".");
  return field ? `${field}: ${i.message}` : i.message;
}
