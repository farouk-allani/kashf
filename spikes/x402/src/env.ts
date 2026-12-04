// T1.2 spike: every ID and URL comes from the repo's .env (node --env-file), never from code.
// Buyer = TESTNET_OPERATOR (pays), seller = TESTNET_SECOND_PORTAL (payTo). Testnet only.

export type SpikeEnv = {
  facilitatorUrl: string;
  mainnetFacilitatorUrl: string;
  mirrorUrl: string;
  usdcTokenId: string;
  feePayers: string[];
  sellerId: string;
  buyerId: string;
  buyerKey: string;
  port: number;
};

function need(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`${name} is empty: set it in .env (see .env.example)`);
  }
  return value;
}

/** Reads only what the spike needs; never logs a value that could be a key. */
export function spikeEnv(): SpikeEnv {
  if ((process.env["KASHF_NETWORK"] ?? "testnet") !== "testnet") {
    throw new Error("The T1.2 spike runs on testnet only (KASHF_NETWORK=testnet)");
  }
  return {
    facilitatorUrl: need("TESTNET_FACILITATOR_URL"),
    mainnetFacilitatorUrl: need("MAINNET_FACILITATOR_URL"),
    mirrorUrl: need("TESTNET_MIRROR_URL"),
    usdcTokenId: need("TESTNET_USDC_TOKEN_ID"),
    feePayers: need("TESTNET_FACILITATOR_FEE_PAYERS").split(","),
    sellerId: need("TESTNET_SECOND_PORTAL_ID"),
    buyerId: need("TESTNET_OPERATOR_ID"),
    buyerKey: need("TESTNET_OPERATOR_KEY"),
    port: Number(process.env["SPIKE_PORT"] ?? "4602"),
  };
}

export function hashscan(kind: "transaction" | "account", id: string): string {
  return `https://hashscan.io/testnet/${kind}/${id}`;
}
