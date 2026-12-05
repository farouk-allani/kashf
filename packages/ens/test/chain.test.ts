// The network side against a mocked JSON-RPC transport: the calls are decoded and answered as the
// Sepolia contracts and the Hedera relay would answer them.
import {
  type Address,
  type Hex,
  createPublicClient,
  createWalletClient,
  custom,
  decodeFunctionData,
  encodeFunctionResult,
  keccak256,
  namehash,
  parseTransaction,
  toHex,
  zeroAddress,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import { describe, expect, it } from "vitest";
import {
  ROLE_SET_TEXT,
  dnsName,
  ensReads,
  erc1271Abi,
  hederaAccounts,
  permissionedResolverAbi,
  profileAbi,
  sendKashfRecord,
  textResource,
  universalResolverAbi,
} from "../src/chain.ts";
import { ERC1271_MAGIC } from "../src/consent.ts";

const UR = "0x00000000000000000000000000000000000000c1" as Address;
const RESOLVER = "0x00000000000000000000000000000000000000c2" as Address;
const KASHF = "0x00000000000000000000000000000000000000c3" as Address;
const CONTRACT_ACCOUNT = "0x00000000000000000000000000000000000000c4" as Address;
const NAME = "demo-entity.example.eth";

type Rpc = { method: string; params?: unknown[] };

function sepoliaClient(records: { text: Record<string, string>; data: Record<string, Hex> }) {
  const request = ({ method, params }: Rpc): Promise<unknown> => {
    if (method === "eth_chainId") return Promise.resolve(toHex(sepolia.id));
    if (method !== "eth_call") throw new Error(`unexpected ${method}`);
    const { to, data } = params?.[0] as { to: Address; data: Hex };
    if (to.toLowerCase() === UR.toLowerCase()) {
      const call = decodeFunctionData({ abi: universalResolverAbi, data });
      if (call.functionName === "findResolver") {
        const found = call.args[0] === dnsName(NAME) ? RESOLVER : zeroAddress;
        return Promise.resolve(
          encodeFunctionResult({
            abi: universalResolverAbi,
            functionName: "findResolver",
            result: [found, namehash(NAME), 0n],
          }),
        );
      }
      const inner = decodeFunctionData({ abi: profileAbi, data: call.args[1] });
      expect(call.args[0]).toBe(dnsName(NAME));
      expect(inner.args[0]).toBe(namehash(NAME));
      const key = inner.args[1];
      const result =
        inner.functionName === "text"
          ? encodeFunctionResult({
              abi: profileAbi,
              functionName: "text",
              result: records.text[key] ?? "",
            })
          : encodeFunctionResult({
              abi: profileAbi,
              functionName: "data",
              result: records.data[key] ?? "0x",
            });
      return Promise.resolve(
        encodeFunctionResult({
          abi: universalResolverAbi,
          functionName: "resolve",
          result: [result, RESOLVER],
        }),
      );
    }
    const call = decodeFunctionData({ abi: permissionedResolverAbi, data });
    if (call.functionName !== "hasRoles") throw new Error("unexpected resolver call");
    const [resource, roles, account] = call.args;
    const granted =
      resource === textResource("kashf") &&
      roles === ROLE_SET_TEXT &&
      account.toLowerCase() === KASHF.toLowerCase();
    return Promise.resolve(
      encodeFunctionResult({
        abi: permissionedResolverAbi,
        functionName: "hasRoles",
        result: granted,
      }),
    );
  };
  return createPublicClient({ chain: sepolia, transport: custom({ request }) });
}

describe("ensReads (UniversalResolver)", () => {
  const reads = ensReads({
    client: sepoliaClient({ text: { kashf: '{"v":1}' }, data: { "accounts[296]": "0x1234" } }),
    universalResolver: UR,
  });

  it("finds the resolver, and null for a name without one", async () => {
    expect(await reads.resolver(NAME)).toBe(RESOLVER);
    expect(await reads.resolver("nobody.example.eth")).toBeNull();
  });

  it("reads text and data records through resolve(name, call)", async () => {
    expect(await reads.text(NAME, "kashf")).toBe('{"v":1}');
    expect(await reads.text(NAME, "agent-context")).toBe("");
    expect(await reads.data(NAME, "accounts[296]")).toBe("0x1234");
    expect(await reads.data(NAME, "accounts[295]")).toBe("0x");
  });

  it("reports the one-key grant: the kashf text key, for Kashf's wallet only", async () => {
    expect(await reads.hasTextGrant(RESOLVER, "kashf", KASHF)).toBe(true);
    expect(await reads.hasTextGrant(RESOLVER, "agent-context", KASHF)).toBe(false);
    expect(await reads.hasTextGrant(RESOLVER, "kashf", CONTRACT_ACCOUNT)).toBe(false);
  });
});

describe("hederaAccounts (JSON-RPC relay)", () => {
  const relay = createPublicClient({
    transport: custom({
      request: ({ method, params }: Rpc) => {
        const p = params as [{ to?: Address; data?: Hex } | Address];
        if (method === "eth_getCode") {
          return Promise.resolve(p[0] === CONTRACT_ACCOUNT ? "0x6001" : "0x");
        }
        if (method === "eth_call") {
          const { data } = p[0] as { data: Hex };
          const call = decodeFunctionData({ abi: erc1271Abi, data });
          expect(call.functionName).toBe("isValidSignature");
          return Promise.resolve(
            encodeFunctionResult({
              abi: erc1271Abi,
              functionName: "isValidSignature",
              result: ERC1271_MAGIC,
            }),
          );
        }
        throw new Error(`unexpected ${method}`);
      },
    }),
  });
  const chain = hederaAccounts({ chainId: 296, relay, hederaId: () => Promise.resolve("0.0.9") });

  it("tells an account with code from one without", async () => {
    expect(chain.chainId).toBe(296);
    expect(await chain.hasCode(CONTRACT_ACCOUNT)).toBe(true);
    expect(await chain.hasCode(KASHF)).toBe(false);
  });

  it("asks the account's ERC-1271 isValidSignature", async () => {
    const digest = keccak256(toHex("digest"));
    expect(await chain.isValidSignature?.(CONTRACT_ACCOUNT, digest, "0x01")).toBe(ERC1271_MAGIC);
  });
});

describe("sendKashfRecord", () => {
  it("signs setText(name, kashf, value) to the entity's resolver and returns once broadcast", async () => {
    const account = privateKeyToAccount(keccak256(toHex("kashf ens wallet test")));
    const sent: Hex[] = [];
    const wallet = createWalletClient({
      account,
      chain: sepolia,
      transport: custom({
        request: ({ method, params }: Rpc) => {
          switch (method) {
            case "eth_chainId":
              return Promise.resolve(toHex(sepolia.id));
            case "eth_getTransactionCount":
              return Promise.resolve("0x7");
            case "eth_estimateGas":
              return Promise.resolve("0x9000");
            case "eth_maxPriorityFeePerGas":
              return Promise.resolve("0x1");
            case "eth_getBlockByNumber":
              return Promise.resolve({ baseFeePerGas: "0x10", number: "0x1", timestamp: "0x1" });
            case "eth_sendRawTransaction":
              sent.push((params as [Hex])[0]);
              return Promise.resolve(keccak256((params as [Hex])[0]));
            default:
              throw new Error(`unexpected ${method}`);
          }
        },
      }),
    });
    const hash = await sendKashfRecord({
      wallet,
      resolver: RESOLVER,
      name: NAME,
      key: "kashf",
      value: '{"v":1}',
    });
    expect(sent).toHaveLength(1);
    expect(hash).toBe(keccak256(sent[0]!));
    const tx = parseTransaction(sent[0]!);
    expect(tx.to?.toLowerCase()).toBe(RESOLVER.toLowerCase());
    expect(tx.chainId).toBe(sepolia.id);
    const call = decodeFunctionData({ abi: permissionedResolverAbi, data: tx.data! });
    expect(call).toEqual({ functionName: "setText", args: [dnsName(NAME), "kashf", '{"v":1}'] });
  });
});
