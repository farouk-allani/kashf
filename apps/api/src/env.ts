// The API's own environment, on top of @kashf/core/config (network, signer, prices, caps). Like the
// core loader: no defaults in code, one line per problem, never a value in a message.
import { z } from "zod";
import { ConfigError } from "@kashf/core/config";

const text = z.string().trim().min(1, { error: "is empty", abort: true });

const ApiEnvSchema = z.object({
  /** The public page (apps/web): every statement links to it. */
  WEB_PUBLIC_URL: text.pipe(z.url({ protocol: /^https?$/, error: "must be an http(s) URL" })),
  /** Proxies in front of the API (0 locally, 1 behind a host's load balancer): the per-IP limit. */
  API_TRUST_PROXY: text.regex(/^[0-9]+$/, "must be a whole number").transform(Number),
});

export type ApiEnv = { webPublicUrl: string; trustProxy: number };

export function loadApiEnv(env: Record<string, string | undefined>): ApiEnv {
  const r = ApiEnvSchema.safeParse(env);
  if (!r.success) {
    throw new ConfigError(
      r.error.issues.map((i) => {
        const name = String(i.path[0] ?? "?");
        return env[name] === undefined
          ? `${name} is missing (see .env.example)`
          : `${name}: ${i.message}`;
      }),
    );
  }
  return {
    webPublicUrl: r.data.WEB_PUBLIC_URL.replace(/\/+$/, ""),
    trustProxy: r.data.API_TRUST_PROXY,
  };
}
