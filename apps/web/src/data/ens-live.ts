// The live reads behind data/ens.ts: Sepolia through the public RPC in config (VITE_ENS_RPC_URL)
// and its UniversalResolver, the Hedera network's JSON-RPC relay for code and ERC-1271 checks, and
// its mirror node for the account ID behind an EVM address. No key, no Kashf API.
import type { Network } from "@kashf/core";
import { ensReads, hederaAccounts } from "@kashf/ens";
import { createClient, http, type Chain, type Client, type PublicClient } from "viem";
import { getCode, getEnsAddress, readContract } from "viem/actions";
import { sepolia } from "viem/chains";
import type { NetworkConfig, WebConfig } from "../config.ts";
import { mirrorFor } from "./clients.ts";
import type { EnsDeps } from "./ens.ts";

const clients = new Map<string, Client>();

/** A bare client: viem's createPublicClient attaches every public action, and some of them bring
 *  abitype's human-readable ABI parser into the bundle. The page uses three actions only. */
function clientFor(url: string, chain?: Chain): Client {
  let c = clients.get(url);
  if (!c) {
    c = createClient({ transport: http(url), ...(chain ? { chain } : {}) });
    clients.set(url, c);
  }
  return c;
}

/** What ensReads and hederaAccounts call on a client: readContract and getCode. */
function reader(c: Client): PublicClient {
  const r: Pick<PublicClient, "readContract" | "getCode"> = {
    readContract: (args) => readContract(c, args),
    getCode: (args) => getCode(c, args),
  };
  return r as PublicClient;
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
  const sepoliaClient = clientFor(ens.rpcUrl, sepolia);
  const mirror = mirrorFor(config, network).client;
  const byChain = new Map<number, Network>();
  for (const n of Object.values(config.networks)) {
    if (n && n.evmChainId !== null) byChain.set(n.evmChainId, n.network);
  }
  return {
    ens: ensReads({ client: reader(sepoliaClient), universalResolver: ens.universalResolver }),
    address: async (name) =>
      (await getEnsAddress(sepoliaClient, {
        name,
        universalResolverAddress: ens.universalResolver,
      })) ?? null,
    accounts: hederaAccounts({
      chainId: net.evmChainId,
      relay: reader(clientFor(net.rpcUrl)),
      hederaId: async (evm) =>
        (await mirror.get<{ account?: string }>(`/api/v1/accounts/${evm}`))?.account ?? null,
    }),
    networkOf: (chainId) => byChain.get(chainId) ?? null,
    recordsChainId: sepolia.id,
    recordKey: ens.recordKey,
    now: () => Math.floor(Date.now() / 1000),
  };
}
