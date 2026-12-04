// The worker's own environment, on top of @kashf/core/config (network, KASHF's signer and topics,
// the ADR-007 caps). Like the core loader: no defaults in code, one line per problem, never a value.
import { z } from "zod";
import { ConfigError } from "@kashf/core/config";

const text = z.string().trim().min(1, { error: "is empty", abort: true });

const WorkerEnvSchema = z.object({
  /**
   * Seconds between passes. Each pass books what happened since the last one, so a sale reaches
   * the ledger within one interval, and a day's DAILY is posted in the first pass after it closes.
   */
  WORKER_INTERVAL_SECONDS: text
    .regex(/^[0-9]+$/, "must be a whole number")
    .transform(Number)
    .refine((v) => v >= 60, "must be at least 60"),
  /**
   * ADR-007: on mainnet the worker signs HCS messages with KASHF's key. It runs there only once
   * Farouk has approved it (T2.10) and set this to true.
   */
  WORKER_MAINNET_APPROVED: text.pipe(z.enum(["true", "false"], { error: "must be true or false" })),
});

export type WorkerEnv = { intervalSeconds: number; mainnetApproved: boolean };

export function loadWorkerEnv(env: Record<string, string | undefined>): WorkerEnv {
  const r = WorkerEnvSchema.safeParse(env);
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
    intervalSeconds: r.data.WORKER_INTERVAL_SECONDS,
    mainnetApproved: r.data.WORKER_MAINNET_APPROVED === "true",
  };
}
