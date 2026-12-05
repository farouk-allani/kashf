// ENS entity statements as a service (T3.1): the cached resolver for one Hedera network and, with
// Kashf's ENS wallet, the `kashf` record writer. Sepolia only until mainnet ENS is approved (T3.11).
// The wallet key stays in this closure: never logged, never returned.
import { type Address, type Hex, createPublicClient, createWalletClient, http } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import { ensReads, hederaAccounts, sendKashfRecord } from "./chain.ts";
import { cachedEntities, type Entity } from "./entity.ts";

export type EnsEntityServiceOptions = {
  ensRpcUrl: string;
  universalResolver: Address;
  /** The Hedera EVM chain the accounts are listed under (295 mainnet, 296 testnet). */
  accountsChainId: number;
  /** The Hedera JSON-RPC relay of that network (code and ERC-1271 checks). */
  hederaRpcUrl: string;
  /** The Hedera account ID with this EVM address (the mirror node), or null. */
  hederaId: (evm: string) => Promise<string | null>;
  cacheSeconds: number;
  writer?: { privateKey: Hex; recordKey: string };
  /** Without a writer: Kashf's ENS wallet and record key, to read the grant and the record only. */
  reader?: { wallet: Address; recordKey: string };
  /** Unix seconds; default the clock. */
  now?: () => number;
};

export type EnsEntityService = {
  resolve: (name: string) => Promise<Entity>;
  /** Present with a writer: sends the record, resolves with the Etherscan link once broadcast. */
  writeRecord?: (entity: Entity, value: string) => Promise<string>;
  /** Kashf's ENS wallet address (public), when there is a writer. */
  wallet?: Address;
};

export function ensEntityService(o: EnsEntityServiceOptions): EnsEntityService {
  const client = createPublicClient({ chain: sepolia, transport: http(o.ensRpcUrl) });
  const relay = createPublicClient({ transport: http(o.hederaRpcUrl) });
  const account = o.writer ? privateKeyToAccount(o.writer.privateKey) : undefined;
  const recordKey = o.writer?.recordKey;
  const kashf = account && recordKey ? { wallet: account.address, recordKey } : o.reader;
  const resolve = cachedEntities(
    {
      ens: ensReads({ client, universalResolver: o.universalResolver }),
      recordsChainId: sepolia.id,
      accounts: hederaAccounts({ chainId: o.accountsChainId, relay, hederaId: o.hederaId }),
      ...(kashf ? { kashf } : {}),
      now: o.now ?? (() => Math.floor(Date.now() / 1000)),
    },
    o.cacheSeconds,
  );
  if (!account || !recordKey) return { resolve };
  const wallet = createWalletClient({ account, chain: sepolia, transport: http(o.ensRpcUrl) });
  const explorer = sepolia.blockExplorers.default.url;
  return {
    resolve,
    wallet: account.address,
    writeRecord: async (entity, value) => {
      if (!entity.resolver) throw new Error(`${entity.name} has no resolver`);
      const hash = await sendKashfRecord({
        wallet,
        resolver: entity.resolver,
        name: entity.name,
        key: recordKey,
        value,
      });
      return `${explorer}/tx/${hash}`;
    },
  };
}
