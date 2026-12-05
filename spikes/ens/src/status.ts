// T1.4 status (read-only): who owns each configured name, which resolver serves it, and whether
// the wallet key in .env is the owner and may write records on that resolver.
//   pnpm --filter @kashf/spike-ens status
import { type Address, formatEther, zeroAddress } from "viem";
import { ROLE_SET_DATA, ROLE_SET_TEXT, admin, registryAbi, resolverAbi } from "./abi.ts";
import {
  address,
  ethLabel,
  etherscanAddress,
  evmAccount,
  publicClient,
  setting,
  sides,
} from "./env.ts";

const client = publicClient();
const registry = address("ENS_ETH_REGISTRY");
console.log(`Sepolia chain ${await client.getChainId()} · block ${await client.getBlockNumber()}`);

for (const side of sides()) {
  const label = ethLabel(side.name);
  const owner = await client.readContract({
    address: registry,
    abi: registryAbi,
    functionName: "findOwner",
    args: [label],
  });
  const expiry = await client.readContract({
    address: registry,
    abi: registryAbi,
    functionName: "findExpiry",
    args: [label],
  });
  const resolver: Address = await client.readContract({
    address: registry,
    abi: registryAbi,
    functionName: "getResolver",
    args: [label],
  });
  console.log(`\n[${side.role}] ${side.name}`);
  console.log(`  owner     ${owner}  ${etherscanAddress(owner)}`);
  console.log(`  expires   ${new Date(Number(expiry) * 1000).toISOString()}`);
  console.log(`  resolver  ${resolver === zeroAddress ? "none" : resolver}`);
  console.log(`  .env ${side.resolverVar}: ${setting(side.resolverVar) ? "set" : "empty"}`);

  if (!setting(side.keyVar)) {
    console.log(`  wallet    ${side.keyVar} is empty in .env`);
    continue;
  }
  const wallet = evmAccount(side.keyVar).address;
  const balance = await client.getBalance({ address: wallet });
  console.log(
    `  wallet    ${wallet} ${wallet === owner ? "= owner ✓" : "≠ owner ✗"} · ${formatEther(balance)} ETH`,
  );
  if (resolver === zeroAddress) continue;
  const code = await client.getCode({ address: resolver });
  if (!code || code === "0x") {
    console.log("  resolver has no code");
    continue;
  }
  try {
    const [text, data] = await Promise.all(
      [ROLE_SET_TEXT, ROLE_SET_DATA].map((role) =>
        client.readContract({
          address: resolver,
          abi: resolverAbi,
          functionName: "hasRootRoles",
          args: [role | admin(role), wallet],
        }),
      ),
    );
    console.log(`  wallet may set text: ${text ? "yes" : "no"} · data: ${data ? "yes" : "no"}`);
  } catch (e) {
    console.log(
      `  resolver is not a PermissionedResolver (${(e as Error).message.split("\n")[0]})`,
    );
  }
}
