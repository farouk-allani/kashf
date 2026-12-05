// T3.10 step: Kashf's agent on the ERC-8004 IdentityRegistry (Sepolia), owned by the Kashf ENS
// wallet. Two writes, because the file lists its own agent ID and the registry assigns the ID:
//   1. register(agentURI) with the file before registration (no `registrations` entry yet);
//      the agent ID from the Registered event is saved to .env as KASHF_ERC8004_AGENT_ID;
//   2. setAgentURI(agentId, agentURI) with the file that lists `eip155:<chain>:<registry>` + ID.
// The agentURI is a base64 data: URI, so the registry entry needs no web host.
// Idempotent: with an ID in .env it only updates a differing agentURI; it refuses to register a
// second agent when the wallet already holds one and .env has no ID. Sepolia only.
//   pnpm --filter @kashf/spike-ens erc8004
import { buildRegistrationFile, encodeAgentUri } from "@kashf/ens";
import { formatEther, getAddress, parseEventLogs } from "viem";
import { identityRegistryAbi } from "./abi.ts";
import {
  address,
  etherscanAddress,
  etherscanTx,
  publicClient,
  saveToEnv,
  setting,
  sides,
  walletClient,
} from "./env.ts";
import { avatar, description, web, x402Endpoint } from "./kashf-agent.ts";

const kashf = sides().find((s) => s.role === "kashf")!;
const registry = address("ERC8004_IDENTITY_REGISTRY");
const client = publicClient();
const wallet = walletClient(kashf.keyVar);
const owner = wallet.account.address;
const chainId = await client.getChainId();

const fileFor = (agentId?: bigint) =>
  encodeAgentUri(
    buildRegistrationFile({
      name: "Kashf",
      description,
      image: avatar,
      web,
      x402: x402Endpoint,
      ensName: kashf.name,
      ...(agentId === undefined ? {} : { registration: { chainId, registry, agentId } }),
    }),
  );

const [registryName, version, held, eth] = await Promise.all([
  client.readContract({ address: registry, abi: identityRegistryAbi, functionName: "name" }),
  client.readContract({ address: registry, abi: identityRegistryAbi, functionName: "getVersion" }),
  client.readContract({
    address: registry,
    abi: identityRegistryAbi,
    functionName: "balanceOf",
    args: [owner],
  }),
  client.getBalance({ address: owner }),
]);
console.log(
  `[erc8004] ${registryName} ${version} on chain ${chainId} · ${etherscanAddress(registry)}`,
);
console.log(`  owner: Kashf ENS wallet ${owner} (${formatEther(eth)} ETH, holds ${held} agent(s))`);
console.log(`  claims: ${kashf.name}`);

let saved = setting("KASHF_ERC8004_AGENT_ID");
if (!saved) {
  if (held > 0n) {
    throw new Error(
      "the Kashf ENS wallet already holds an ERC-8004 agent but KASHF_ERC8004_AGENT_ID is empty: " +
        "find its ID on Etherscan and set it in .env; not registering a second agent",
    );
  }
  const hash = await wallet.writeContract({
    address: registry,
    abi: identityRegistryAbi,
    functionName: "register",
    args: [fileFor()],
  });
  const receipt = await client.waitForTransactionReceipt({ hash, confirmations: 2 });
  console.log(`  register: ${receipt.status} · ${etherscanTx(hash)}`);
  if (receipt.status !== "success") throw new Error(`register reverted: ${hash}`);
  const [event] = parseEventLogs({
    abi: identityRegistryAbi,
    eventName: "Registered",
    logs: receipt.logs.filter((l) => getAddress(l.address) === registry),
  });
  if (!event) throw new Error(`no Registered event in ${hash}`);
  saved = event.args.agentId.toString();
  saveToEnv("KASHF_ERC8004_AGENT_ID", saved);
}

const agentId = BigInt(saved);
const holder = await client.readContract({
  address: registry,
  abi: identityRegistryAbi,
  functionName: "ownerOf",
  args: [agentId],
});
if (getAddress(holder) !== owner) {
  throw new Error(`agent ${agentId} is owned by ${holder}, not the Kashf ENS wallet`);
}
console.log(`  agent ${agentId}: owned by the Kashf ENS wallet ✓`);

const wanted = fileFor(agentId);
const current = await client.readContract({
  address: registry,
  abi: identityRegistryAbi,
  functionName: "tokenURI",
  args: [agentId],
});
if (current === wanted) {
  console.log("  agentURI already lists this registry entry: nothing sent");
} else {
  const hash = await wallet.writeContract({
    address: registry,
    abi: identityRegistryAbi,
    functionName: "setAgentURI",
    args: [agentId, wanted],
  });
  const receipt = await client.waitForTransactionReceipt({ hash, confirmations: 2 });
  console.log(
    `  setAgentURI (file lists eip155:${chainId}:${registry} #${agentId}): ${receipt.status} · ${etherscanTx(hash)}`,
  );
  if (receipt.status !== "success") throw new Error(`setAgentURI reverted: ${hash}`);
}
