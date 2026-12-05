// The live reads behind data/ens.ts: Sepolia through the public RPC in config (VITE_ENS_RPC_URL)
// and its UniversalResolver, the Hedera network's JSON-RPC relay for code and ERC-1271 checks, and
// its mirror node for the account ID behind an EVM address. No key, no Kashf API.
import type { Network } from "@kashf/core";
import { ensReads, hederaAccounts } from "@kashf/ens";
import { createPublicClient, http, type PublicClient } from "viem";
import { sepolia } from "viem/chains";
import type { EnsConfig, NetworkConfig, WebConfig } from "../config.ts";
import { mirrorFor } from "./clients.ts";
import type { EnsDeps } from "./ens.ts";

let sepoliaClient: PublicClient | undefined;
const relays = new Map<string, PublicClient>();

function ensClient(ens: EnsConfig): PublicClient {
  sepoliaClient ??= createPublicClient({ chain: sepolia, transport: http(ens.rpcUrl) });
  return sepoliaClient;
}

/** Why ENS cannot be checked on this network, or null when it can. */
export function ensUnavailable(config: WebConfig, net: NetworkConfig): string | null {
  if (!config.ens) return "This page was built without ENS settings.";
  if (net.evmChainId === null || net.rpcUrl === null) {
    return `ENS names are not checked on ${net.network} in this build.`;
  }
  return null;
}

export function liveEnsDeps(config: WebConfig, network: Network): EnsDeps {
  const ens = config.ens;
  const net = config.networks[network];
  if (!ens || !net || net.evmChainId === null || net.rpcUrl === null) {
    throw new Error(`ENS is not configured for ${network}`);
  }
  const client = ensClient(ens);
  let relay = relays.get(net.rpcUrl);
  if (!relay) {
    relay = createPublicClient({ transport: http(net.rpcUrl) });
    relays.set(net.rpcUrl, relay);
  }
  const mirror = mirrorFor(config, network).client;
  const byChain = new Map<number, Network>();
  for (const n of Object.values(config.networks)) {
    if (n && n.evmChainId !== null) byChain.set(n.evmChainId, n.network);
  }
  return {
    ens: ensReads({ client, universalResolver: ens.universalResolver }),
    address: async (name) =>
      (await client.getEnsAddress({ name, universalResolverAddress: ens.universalResolver })) ??
      null,
    accounts: hederaAccounts({
      chainId: net.evmChainId,
      relay,
      hederaId: async (evm) =>
        (await mirror.get<{ account?: string }>(`/api/v1/accounts/${evm}`))?.account ?? null,
    }),
    networkOf: (chainId) => byChain.get(chainId) ?? null,
    recordsChainId: sepolia.id,
    recordKey: ens.recordKey,
    now: () => Math.floor(Date.now() / 1000),
  };
}
