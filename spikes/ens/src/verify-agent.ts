// T3.10 acceptance: verify Kashf's ERC-8004 agent the way draft ENSIP-25 says a client does,
// starting from the registry entry, with reads only (every name through the UniversalResolver):
//   registry + agent ID → owner and agentURI → the registration file → the ENS name it claims
//   → agent-registration[<registry>][<agentId>] on that name: non-empty = verified
// then back: the file lists this exact registry entry. Two checks that must fail show the link is
// specific: another agent ID on the same name, and this agent's key on a name that never set it.
//   pnpm --filter @kashf/spike-ens verify-agent
import {
  agentRegistrationKey,
  decodeAgentUri,
  isAgentRegistrationVerified,
  parseRegistrationFile,
  registrationListsAgent,
} from "@kashf/ens";
import { decodeFunctionResult, encodeFunctionData, namehash } from "viem";
import { identityRegistryAbi, profileAbi, universalResolverAbi } from "./abi.ts";
import { address, etherscanAddress, need, publicClient, sides } from "./env.ts";
import { dnsName } from "./records.ts";

const c = publicClient();
const ur = address("ENS_UNIVERSAL_RESOLVER");
const registry = address("ERC8004_IDENTITY_REGISTRY");
const agentId = BigInt(need("KASHF_ERC8004_AGENT_ID"));
const chainId = await c.getChainId();
const entry = { chainId, registry, agentId };

async function text(name: string, key: string): Promise<string> {
  const call = encodeFunctionData({
    abi: profileAbi,
    functionName: "text",
    args: [namehash(name), key],
  });
  const [raw] = await c.readContract({
    address: ur,
    abi: universalResolverAbi,
    functionName: "resolve",
    args: [dnsName(name), call],
  });
  return decodeFunctionResult({ abi: profileAbi, functionName: "text", data: raw });
}

let failures = 0;
const check = (ok: boolean, line: string) => {
  if (!ok) failures++;
  console.log(`  ${ok ? "✓" : "✗"} ${line}`);
};

console.log(`[registry] eip155:${chainId}:${registry} agent ${agentId}`);
console.log(`  ${etherscanAddress(registry)}`);
const [owner, uri] = await Promise.all([
  c.readContract({
    address: registry,
    abi: identityRegistryAbi,
    functionName: "ownerOf",
    args: [agentId],
  }),
  c.readContract({
    address: registry,
    abi: identityRegistryAbi,
    functionName: "tokenURI",
    args: [agentId],
  }),
]);
console.log(`  owner ${owner}`);
const file = parseRegistrationFile(decodeAgentUri(uri));
console.log(`  agentURI: on-chain data: URI, ${uri.length} chars, name "${file.name}"`);
check(file.ensNames.length > 0, `claims ENS name(s): ${file.ensNames.join(", ") || "none"}`);

const key = agentRegistrationKey(entry);
console.log(`\n[ENSIP-25] ${key}`);
for (const name of file.ensNames) {
  const value = await text(name, key);
  check(
    isAgentRegistrationVerified(value),
    `${name} confirms this agent (record = ${JSON.stringify(value)})`,
  );
}
check(registrationListsAgent(file, entry), "and the file lists this exact registry entry back");

console.log("\n[must fail]");
const kashfName = sides().find((s) => s.role === "kashf")!.name;
const otherKey = agentRegistrationKey({ ...entry, agentId: agentId + 1n });
const other = await text(kashfName, otherKey);
check(
  !isAgentRegistrationVerified(other),
  `${kashfName} does not confirm agent ${agentId + 1n}: verification fails as it should`,
);
const demoName = sides().find((s) => s.role === "demo")!.name;
const borrowed = await text(demoName, key);
check(
  !isAgentRegistrationVerified(borrowed),
  `${demoName} never set agent ${agentId}'s record: claiming it would fail`,
);

console.log(failures ? `\n${failures} check(s) failed` : "\nverified: registry → ENS → registry");
process.exitCode = failures ? 1 : 0;
