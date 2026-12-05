// The API on a serverless host (Vercel Functions, Node runtime; `pnpm --filter api build:hosted`).
// Each instance composes the service once, on its first request, from the host's environment
// settings: the same config loaders, ADR-007 mainnet gate and topic-counted cap as the local server.
// A bad environment or a mainnet start without approval answers 503 and logs the reason (names
// only, never a value).
import type { IncomingMessage, ServerResponse } from "node:http";
import { composeApi, type ApiService } from "./service.ts";

const log = (line: string) => console.error(`[api] ${line}`);
let ready: Promise<ApiService> | undefined;

function start(): Promise<ApiService> {
  ready ??= composeApi(process.env, log).catch((err: unknown) => {
    ready = undefined; // the next request tries again
    throw err;
  });
  return ready;
}

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  let api: ApiService;
  try {
    api = await start();
  } catch (err) {
    log(`not started: ${(err as Error).message}`);
    res.statusCode = 503;
    res.setHeader("content-type", "application/json; charset=utf-8");
    res.end(
      JSON.stringify({
        error: "upstream_unavailable",
        message: "Kashf's API is not available on this host right now. Try again later.",
      }),
    );
    return;
  }
  await new Promise<void>((resolve) => {
    res.on("finish", resolve);
    res.on("close", resolve);
    api.app(req, res);
  });
}
