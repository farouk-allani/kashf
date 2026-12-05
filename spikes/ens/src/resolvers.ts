// T1.4 step: each name has its own PermissionedResolver (the one-key grant covers every name a
// resolver serves, so the demo entity must not share one with Kashf). Checks, then records the
// resolver addresses in .env. Idempotent; changes nothing on chain.
//   pnpm --filter @kashf/spike-ens resolvers
import {
  type Address,
  getAddress,
  hexToBigInt,
  isAddressEqual,
  keccak256,
  numberToHex,
  slice,
  toHex,
  zeroAddress,
} from "viem";
import { ROLE_SET_DATA, ROLE_SET_TEXT, admin, registryAbi, resolverAbi } from "./abi.ts";
import {
  address,
  ethLabel,
  etherscanAddress,
  evmAccount,
  publicClient,
  saveToEnv,
  setting,
  sides,
} from "./env.ts";

// ERC-1967 implementation slot, as the EIP defines it: keccak256("eip1967.proxy.implementation") - 1.
const IMPLEMENTATION_SLOT = numberToHex(
  hexToBigInt(keccak256(toHex("eip1967.proxy.implementation"))) - 1n,
  {
    size: 32,
  },
);

const client = publicClient();
const registry = address("ENS_ETH_REGISTRY");
const impl = address("ENS_PERMISSIONED_RESOLVER_IMPL");
const seen: Address[] = [];

for (const side of sides()) {
  const label = ethLabel(side.name);
  const owner = evmAccount(side.keyVar).address;
  const resolver = await client.readContract({
    address: registry,
    abi: registryAbi,
    functionName: "getResolver",
    args: [label],
  });
  if (isAddressEqual(resolver, zeroAddress)) throw new Error(`${side.name} has no resolver`);

  const slotValue = await client.getStorageAt({ address: resolver, slot: IMPLEMENTATION_SLOT });
  const implementation = getAddress(slice(slotValue ?? "0x", 12, 32));
  const isOwnAdmin = await client.readContract({
    address: resolver,
    abi: resolverAbi,
    functionName: "hasRootRoles",
    args: [admin(ROLE_SET_TEXT) | admin(ROLE_SET_DATA) | ROLE_SET_TEXT | ROLE_SET_DATA, owner],
  });
  const shared = seen.some((r) => isAddressEqual(r, resolver));
  seen.push(resolver);

  console.log(`[${side.role}] ${side.name} → resolver ${resolver}`);
  console.log(`  ${etherscanAddress(resolver)}`);
  console.log(
    `  implementation ${implementation} ${isAddressEqual(implementation, impl) ? "= PermissionedResolverImpl ✓" : "≠ PermissionedResolverImpl ✗"}`,
  );
  console.log(`  owner holds text/data roles and their admin roles: ${isOwnAdmin ? "✓" : "✗"}`);
  console.log(`  shared with the other name: ${shared ? "yes ✗" : "no ✓"}`);
  if (!isAddressEqual(implementation, impl) || !isOwnAdmin || shared) {
    throw new Error(
      `${side.name}: not its own PermissionedResolver; deploy one (VerifiableFactory)`,
    );
  }

  const recorded = setting(side.resolverVar);
  if (!recorded) saveToEnv(side.resolverVar, resolver);
  else if (!isAddressEqual(recorded as Address, resolver)) {
    throw new Error(`${side.resolverVar} in .env differs from the registry's resolver`);
  } else console.log(`  ${side.resolverVar} already in .env ✓`);
}
