// T1.4 acceptance: read everything back through the UniversalResolver, as any client would.
//   name → resolver → owned accounts (ENSIP-28 consent ✓, Hedera ID from the mirror) → records
//   → the one-key grant (active for `kashf` only)
// Read-only.
//   pnpm --filter @kashf/spike-ens readback
import {
  accountsKey,
  decodeAccounts,
  decodePaymentPreference,
  evmChainId,
  proofKey,
  verifyConsent,
} from "@kashf/ens";
import {
  type Address,
  type Hex,
  decodeFunctionResult,
  encodeFunctionData,
  keccak256,
  namehash,
  toHex,
} from "viem";
import { ROLE_SET_TEXT, profileAbi, resolverAbi, universalResolverAbi } from "./abi.ts";
import { address, evmAccount, need, publicClient, sides } from "./env.ts";
import { dnsName } from "./records.ts";

const c = publicClient();
const ur = address("ENS_UNIVERSAL_RESOLVER");
const chainId = await c.getChainId();
const now = Math.floor(Date.now() / 1000);
const testnetChain = Number(need("HEDERA_TESTNET_EVM_CHAIN_ID"));
const mainnetChain = Number(need("HEDERA_MAINNET_EVM_CHAIN_ID"));
const mirror = need("TESTNET_MIRROR_URL");
const recordKey = need("ENS_RECORD_KEY");

async function viaUR(name: string, call: Hex): Promise<[Hex, Address]> {
  const [raw, resolver] = await c.readContract({
    address: ur,
    abi: universalResolverAbi,
    functionName: "resolve",
    args: [dnsName(name), call],
  });
  return [raw, resolver];
}

async function text(name: string, key: string): Promise<string> {
  const call = encodeFunctionData({
    abi: profileAbi,
    functionName: "text",
    args: [namehash(name), key],
  });
  const [raw] = await viaUR(name, call);
  return decodeFunctionResult({ abi: profileAbi, functionName: "text", data: raw });
}

async function data(name: string, key: string): Promise<Hex> {
  const call = encodeFunctionData({
    abi: profileAbi,
    functionName: "data",
    args: [namehash(name), key],
  });
  const [raw] = await viaUR(name, call);
  return decodeFunctionResult({ abi: profileAbi, functionName: "data", data: raw });
}

async function hederaId(evm: string): Promise<string> {
  const res = await fetch(`${mirror}/api/v1/accounts/${evm}`);
  if (!res.ok) return `not found on the mirror (${res.status})`;
  return ((await res.json()) as { account: string }).account;
}

async function ownedAccounts(name: string, accountChainId: number) {
  const listed = decodeAccounts(await data(name, accountsKey(accountChainId)));
  console.log(`  accounts[${accountChainId}]: ${listed.length} listed`);
  for (const evm of listed) {
    const proof = await data(name, proofKey(accountChainId, evm));
    const check = { name, recordsChainId: chainId, accountChainId, account: evm, now };
    const result = await verifyConsent({ ...check, proof, accountHasCode: false });
    console.log(
      `    ${evm} = ${await hederaId(evm)}  consent ${result.verified ? "✓" : `✗ ${result.reason}`}`,
    );
  }
  return listed;
}

const [kashf, demo] = [
  sides().find((s) => s.role === "kashf")!,
  sides().find((s) => s.role === "demo")!,
];

for (const side of [demo, kashf]) {
  const [resolver] = await c.readContract({
    address: ur,
    abi: universalResolverAbi,
    functionName: "findResolver",
    args: [dnsName(side.name)],
  });
  console.log(`\n${side.name} → resolver ${resolver} (via UniversalResolver ${ur})`);
  console.log(`  alias: ${await text(side.name, "alias")}`);
  console.log(`  description: ${await text(side.name, "description")}`);
  await ownedAccounts(side.name, testnetChain);

  if (side.role === "demo") {
    const kashfWallet = evmAccount("KASHF_ENS_PRIVATE_KEY").address;
    const resource = BigInt(keccak256(toHex(recordKey)));
    const [granted, wide] = await Promise.all([
      c.readContract({
        address: resolver,
        abi: resolverAbi,
        functionName: "hasRoles",
        args: [resource, ROLE_SET_TEXT, kashfWallet],
      }),
      c.readContract({
        address: resolver,
        abi: resolverAbi,
        functionName: "hasRootRoles",
        args: [ROLE_SET_TEXT, kashfWallet],
      }),
    ]);
    console.log(
      `  grant: Kashf ENS wallet may set "${recordKey}" ${granted ? "✓" : "✗"} · every text record ${wide ? "✗ yes" : "no ✓"}`,
    );
    console.log(`  ${recordKey}: ${(await text(side.name, recordKey)) || "(absent)"}`);

    // A consent moved to another name fails: replay the first proof against Kashf's own name.
    const [first] = decodeAccounts(await data(side.name, accountsKey(testnetChain)));
    const moved = await verifyConsent({
      name: kashf.name,
      recordsChainId: chainId,
      accountChainId: testnetChain,
      account: first!,
      proof: await data(side.name, proofKey(testnetChain, first!)),
      now,
      accountHasCode: false,
    });
    console.log(
      `  the same proof read as ${kashf.name}'s: ${moved.verified ? "✗ accepted" : `${moved.reason} ✓`}`,
    );
  } else {
    const context = await text(side.name, "agent-context");
    console.log(
      `  agent-context: ${context.split("\n").length} lines, "${context.split("\n")[2]}"`,
    );
    console.log(`  agent-endpoint[x402]: ${await text(side.name, "agent-endpoint[x402]")}`);
    console.log(`  agent-endpoint[web]: ${await text(side.name, "agent-endpoint[web]")}`);
    console.log(`  avatar: ${await text(side.name, "avatar")}`);
    const preference = decodePaymentPreference(await data(side.name, "payment-preference"));
    console.log(
      `  payment-preference: ${
        preference
          ?.map((e) => {
            const chain = evmChainId(e);
            const where = chain === mainnetChain ? "Hedera mainnet" : `chain ${chain}`;
            return e.address === "0x" ? `native on ${where}` : `token ${e.address} on ${where}`;
          })
          .join(", ") ?? "malformed (ignored)"
      }`,
    );
  }
}
