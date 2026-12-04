// T1.3 spike: every ID and URL comes from the repo's .env (node --env-file) or the command line,
// never from code. Third-party mainnet account IDs are passed as arguments and never committed.

export type Network = "mainnet" | "testnet";

export type NetworkConfig = {
  network: Network;
  mirrorUrl: string;
  /** Facilitator fee payers: a transaction they pay is an x402 settlement (a sale). */
  feePayers: string[];
};

function need(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is empty: set it in .env (see .env.example)`);
  return value;
}

function list(name: string): string[] {
  return need(name)
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

export function networkConfig(network: Network): NetworkConfig {
  return network === "mainnet"
    ? {
        network,
        mirrorUrl: need("MAINNET_MIRROR_URL"),
        feePayers: list("FACILITATOR_FEE_PAYERS"),
      }
    : {
        network,
        mirrorUrl: need("TESTNET_MIRROR_URL"),
        feePayers: list("TESTNET_FACILITATOR_FEE_PAYERS"),
      };
}

/** Books parameters (ADR-006), read from .env so the spike measures what the engine will use. */
export function bookParams(): { hops: number; hubMin: number; fundingWindowDays: number } {
  return {
    hops: Number(need("LINEAGE_HOPS")),
    hubMin: Number(need("HUB_MIN_CREATIONS")),
    fundingWindowDays: Number(need("FUNDING_WINDOW_DAYS")),
  };
}

export function maxRps(): number {
  return Number(process.env["MIRROR_MAX_RPS"] ?? "20");
}

/** Reads an optional env value (an account ID of Farouk's own); returns undefined when empty. */
export function optional(name: string): string | undefined {
  return process.env[name]?.trim() || undefined;
}

export function hashscan(network: Network, kind: "transaction" | "account", id: string): string {
  return `https://hashscan.io/${network}/${kind}/${id}`;
}
