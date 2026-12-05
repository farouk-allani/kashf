// T1.4 step: Kashf's own name, written by the Kashf ENS wallet in one multicall.
//   alias, description (ENSIP-18), avatar (ENSIP-12), url
//   agent-context, agent-endpoint[x402], agent-endpoint[web] (draft ENSIP-26)
//   payment-preference: USDC then HBAR on Hedera mainnet, chain 295 (draft ENSIP-31)
//   accounts[296]: KASHF's testnet account with its signed consent (draft ENSIP-28)
//   agent-registration[<registry>][<agentId>] = "1": Kashf's ERC-8004 agent (draft ENSIP-25),
//     once `erc8004` has registered it (T3.10)
// Every value comes from config. Idempotent: only differing records are sent.
//   pnpm --filter @kashf/spike-ens kashf-profile
import {
  AGENT_REGISTRATION_VALUE,
  agentRegistrationKey,
  encodeEvmInteropAddress,
  encodePaymentPreference,
  hederaLongZeroAddress,
  parseInteropAddresses,
} from "@kashf/ens";
import { address, need, publicClient, setting, sides } from "./env.ts";
import { avatar, description, web, x402Endpoint } from "./kashf-agent.ts";
import { ownedAccountRecords } from "./owned-accounts.ts";
import { type Wanted, writeRecords } from "./records.ts";

const kashf = sides().find((s) => s.role === "kashf")!;
const resolver = address(kashf.resolverVar);

const mainnetChain = Number(need("HEDERA_MAINNET_EVM_CHAIN_ID"));
const testnetChain = Number(need("HEDERA_TESTNET_EVM_CHAIN_ID"));
const price = `$${need("PRICE_BASE_USDC")} + $${need("PRICE_PER_100_TX_USDC")} per 100 transactions in the period, capped at $${need("PRICE_CAP_USDC")}`;

const context = `# Kashf

${description}

- **What you get:** a statement of a Hedera account's payments for a period. Each line sits in a column: external, related, internal, owner, other or cost, with the evidence for it. Where no link is found, it says "no link found within 3 hops".
- **Who it books:** only the account that pays. A request about another account is refused before any payment.
- **Price:** ${price}. USDC or HBAR on Hedera mainnet; testnet USDC on testnet.
- **Pay:** x402 v2 at \`agent-endpoint[x402]\` (POST, body \`{account, from, to, network}\`).
- **Check:** each statement's hash is published on Hedera Consensus Service; rebuild it in your browser at \`agent-endpoint[web]\`.
`;

const preference = encodePaymentPreference([
  ...parseInteropAddresses(
    encodeEvmInteropAddress(mainnetChain, hederaLongZeroAddress(need("MAINNET_USDC_TOKEN_ID"))),
  ),
  ...parseInteropAddresses(encodeEvmInteropAddress(mainnetChain)),
]);

const agentId = setting("KASHF_ERC8004_AGENT_ID");
const registration: Wanted[] = agentId
  ? [
      {
        kind: "text",
        key: agentRegistrationKey({
          chainId: await publicClient().getChainId(),
          registry: address("ERC8004_IDENTITY_REGISTRY"),
          agentId,
        }),
        value: AGENT_REGISTRATION_VALUE,
      },
    ]
  : [];

const wanted: Wanted[] = [
  { kind: "text", key: "alias", value: "Kashf" },
  { kind: "text", key: "description", value: description },
  { kind: "text", key: "avatar", value: avatar },
  { kind: "text", key: "url", value: web },
  { kind: "text", key: "agent-context", value: context },
  { kind: "text", key: "agent-endpoint[x402]", value: x402Endpoint },
  { kind: "text", key: "agent-endpoint[web]", value: web },
  { kind: "data", key: "payment-preference", value: preference as `0x${string}` },
  ...(await ownedAccountRecords({
    name: kashf.name,
    resolver,
    accountChainId: testnetChain,
    keyVars: ["KASHF_TESTNET_KEY"],
  })),
  ...registration,
];

console.log(`[kashf] ${kashf.name} on resolver ${resolver}`);
const hash = await writeRecords(kashf.keyVar, resolver, kashf.name, wanted);
if (!hash) console.log("  every record already matches: nothing sent");
