// The API on a serverless host (Vercel Functions, Node runtime; `pnpm --filter api build:hosted`).
// Each instance composes the service once, on its first request, from the host's environment
// settings: the same config loaders, ADR-007 mainnet gate and topic-counted cap as the local server.
// While the environment is refused (a missing setting such as the signing key, or mainnet without
// API_MAINNET_APPROVED), nothing that can sign exists: GET /healthz says which network this is and
// why it is not serving, every other route answers 503, and the reason is logged (names only,
// never a value).
import type { IncomingMessage, ServerResponse } from "node:http";
import { Network } from "@kashf/core";
import { ConfigError } from "@kashf/core/config";
import { MainnetNotApproved, composeApi, type ApiService } from "./service.ts";

const log = (line: string) => console.error(`[api] ${line}`);
let ready: Promise<ApiService> | undefined;

function start(): Promise<ApiService> {
  ready ??= composeApi(process.env, log).catch((err: unknown) => {
    ready = undefined; // the next request tries again
    throw err;
  });
  return ready;
}

/** Why the service is not serving, as a category: never a setting's name or value. */
function reasonOf(err: unknown): "not_configured" | "not_approved" | "not_started" {
  if (err instanceof ConfigError) return "not_configured";
  if (err instanceof MainnetNotApproved) return "not_approved";
  return "not_started";
}

function refuse(req: IncomingMessage, res: ServerResponse, err: unknown): void {
  res.statusCode = 503;
  res.setHeader("content-type", "application/json; charset=utf-8");
  if (req.url?.split("?")[0] === "/healthz") {
    const net = Network.safeParse(process.env.KASHF_NETWORK?.trim());
    res.end(
      JSON.stringify({
        ok: false,
        network: net.success ? net.data : null,
        serving: false,
        reason: reasonOf(err),
      }),
    );
    return;
  }
  res.end(
    JSON.stringify({
      error: "upstream_unavailable",
      message: "Kashf's API is not available on this host right now. Try again later.",
    }),
  );
}

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  let api: ApiService;
  try {
    api = await start();
  } catch (err) {
    log(`not started: ${(err as Error).message}`);
    refuse(req, res, err);
    return;
  }
  await new Promise<void>((resolve) => {
    res.on("finish", resolve);
    res.on("close", resolve);
    api.app(req, res);
  });
}
