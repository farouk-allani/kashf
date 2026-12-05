// T1.4 step: the one-key grant (ENSv2 Enhanced Access Control).
// 1. The demo entity's wallet lets the Kashf ENS wallet set exactly one text record, `kashf`
//    (grantSetterRoles with an encoded setText(_, "kashf", _)): the resolver's own decodeSetter
//    shows the resource and role it maps to.
// 2. Kashf writes `kashf` on the demo entity's name: succeeds.
// 3. Kashf tries `agent-context` on the same name: refused. With --send-revert the refused write
//    is also sent on chain (fixed gas, no estimate) so Etherscan shows the revert.
// Idempotent: an active grant and a matching record send nothing.
//   pnpm --filter @kashf/spike-ens grant [-- --send-revert]
import {
  type Hex,
  BaseError,
  ContractFunctionRevertedError,
  encodeFunctionData,
  keccak256,
  toHex,
} from "viem";
import { ROLE_SET_TEXT, resolverAbi } from "./abi.ts";
import {
  address,
  etherscanTx,
  evmAccount,
  need,
  publicClient,
  sides,
  walletClient,
} from "./env.ts";
import { dnsName, readText } from "./records.ts";

const c = publicClient();
const demo = sides().find((s) => s.role === "demo")!;
const resolver = address(demo.resolverVar);
const recordKey = need("ENS_RECORD_KEY");
const kashfWallet = evmAccount("KASHF_ENS_PRIVATE_KEY").address;
const sendRevert = process.argv.includes("--send-revert");

// 1. The grant.
const setter = encodeFunctionData({
  abi: resolverAbi,
  functionName: "setText",
  args: [dnsName(demo.name), recordKey, ""],
});
const [, resource, role] = await c.readContract({
  address: resolver,
  abi: resolverAbi,
  functionName: "decodeSetter",
  args: [setter],
});
console.log(`[grant] ${demo.name} resolver ${resolver}`);
console.log(
  `  setter setText(_, "${recordKey}", _) → resource ${toHex(resource, { size: 32 })} (keccak256("${recordKey}") = ${keccak256(toHex(recordKey))}), role ${role === ROLE_SET_TEXT ? "ROLE_SET_TEXT" : role.toString()}`,
);
const hasGrant = () =>
  c.readContract({
    address: resolver,
    abi: resolverAbi,
    functionName: "hasRoles",
    args: [resource, ROLE_SET_TEXT, kashfWallet],
  });
if (await hasGrant()) {
  console.log(`  grant to Kashf ENS wallet ${kashfWallet}: already active ✓`);
} else {
  const hash = await walletClient(demo.keyVar).writeContract({
    address: resolver,
    abi: resolverAbi,
    functionName: "grantSetterRoles",
    args: [setter, kashfWallet],
  });
  // Two confirmations: a load-balanced public RPC may estimate the next write on a node that
  // has not seen the grant yet (seen on the first run: EACUnauthorizedAccountRoles).
  const receipt = await c.waitForTransactionReceipt({ hash, confirmations: 2 });
  console.log(`  grantSetterRoles → ${receipt.status} · ${etherscanTx(hash)}`);
  if (receipt.status !== "success" || !(await hasGrant())) throw new Error("grant not active");
  console.log(`  grant to Kashf ENS wallet ${kashfWallet}: active ✓`);
}
const rootText = await c.readContract({
  address: resolver,
  abi: resolverAbi,
  functionName: "hasRootRoles",
  args: [ROLE_SET_TEXT, kashfWallet],
});
console.log(`  Kashf may set every text record: ${rootText ? "yes ✗" : "no ✓"}`);

// 2. Kashf writes its one record. A placeholder until T3.1 writes a real statement summary.
const value = JSON.stringify({ v: 1, note: "T1.4 grant check: no statement for this entity yet" });
const kashf = walletClient("KASHF_ENS_PRIVATE_KEY");
if ((await readText(c, resolver, demo.name, recordKey)) === value) {
  console.log(`[kashf] "${recordKey}" already written ✓`);
} else {
  const hash = await kashf.writeContract({
    address: resolver,
    abi: resolverAbi,
    functionName: "setText",
    args: [dnsName(demo.name), recordKey, value],
  });
  const receipt = await c.waitForTransactionReceipt({ hash });
  console.log(`[kashf] setText "${recordKey}" → ${receipt.status} · ${etherscanTx(hash)}`);
  if (receipt.status !== "success") throw new Error("Kashf's write to its granted key reverted");
}

// 3. Any other key is refused.
const forbidden = {
  address: resolver,
  abi: resolverAbi,
  functionName: "setText",
  args: [dnsName(demo.name), "agent-context", "written by Kashf"],
  account: kashf.account,
} as const;
try {
  await c.simulateContract(forbidden);
  throw new Error("Kashf could write agent-context on the entity: the grant is too wide");
} catch (e) {
  const revert =
    e instanceof BaseError ? e.walk((x) => x instanceof ContractFunctionRevertedError) : null;
  const name = revert instanceof ContractFunctionRevertedError ? revert.data?.errorName : undefined;
  if (!name) throw e;
  console.log(`[kashf] setText "agent-context" refused: ${name} ✓`);
}
if (sendRevert) {
  const hash: Hex = await kashf.writeContract({ ...forbidden, gas: 120_000n });
  const receipt = await c.waitForTransactionReceipt({ hash });
  console.log(`  sent on chain → ${receipt.status} · ${etherscanTx(hash)}`);
  if (receipt.status !== "reverted") throw new Error("the forbidden write did not revert");
}
