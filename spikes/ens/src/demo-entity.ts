// T1.4 step: the labelled demo entity's name, written by the demo entity's own ENS wallet.
//   alias, description: says plainly that it is a test fixture
//   accounts[296]: DEMO_SELLER and DEMO_TREASURY, each consent signed by that Hedera account's key
// DEMO_RELATED (T1.7) is deliberately not listed: Kashf must find it as an undeclared link.
// Idempotent: only differing records are sent.
//   pnpm --filter @kashf/spike-ens demo-entity
import { address, need, sides } from "./env.ts";
import { ownedAccountRecords } from "./owned-accounts.ts";
import { type Wanted, writeRecords } from "./records.ts";

const demo = sides().find((s) => s.role === "demo")!;
const resolver = address(demo.resolverVar);

const wanted: Wanted[] = [
  { kind: "text", key: "alias", value: "Kashf demo entity" },
  {
    kind: "text",
    key: "description",
    value:
      "A labelled test fixture for Kashf's ENS demo, not a real company: two Hedera testnet accounts declared as one entity.",
  },
  ...(await ownedAccountRecords({
    name: demo.name,
    resolver,
    accountChainId: Number(need("HEDERA_TESTNET_EVM_CHAIN_ID")),
    keyVars: ["DEMO_SELLER_KEY", "DEMO_TREASURY_KEY"],
  })),
];

console.log(`[demo] ${demo.name} on resolver ${resolver}`);
const hash = await writeRecords(demo.keyVar, resolver, demo.name, wanted);
if (!hash) console.log("  every record already matches: nothing sent");
