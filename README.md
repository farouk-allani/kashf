Kashf keeps an AI agent's books on Hedera and shows which revenue came from someone else.

# Kashf

**A statement of account for AI agents.** An agent pays Kashf over x402 on Hedera, from its own account. Kashf reads the agent's history from the mirror node and puts every payment in a column. A payment from an account linked to the agent, by creation, shared key, funding or a round trip, is a related-party receipt, not revenue. Kashf publishes the statement's hash on HCS, and anyone can rebuild it from public data.

```text
Statement · demo entity (labelled fixture, Hedera testnet) · 12 lines · hash 9a1ee0a4…f0d6
external revenue   2.2602 HBAR   1 sale from an outside buyer     no link found within 3 hops
related receipts   1.1301 HBAR   1 sale from an undeclared account  created by the treasury, which the owner created;
                                                                     the treasury funded it
internal           4 lines       seller ⇄ treasury, both declared  eliminated
owner capital      10 HBAR       2 transfers from the owner        the owner created the seller
costs              4 lines       network fees, 2 HBAR to create the related account
```

**Links:** video (on the ETHGlobal project page) · live page [kashf.dev](https://kashf.dev) · API [api.kashf.dev](https://api.kashf.dev) (mainnet) and [api.testnet.kashf.dev](https://api.testnet.kashf.dev) · Kashf's books on HCS: [`kashf-ledger`](https://hashscan.io/mainnet/topic/0.0.10976415) · a mainnet settlement: [HashScan](https://hashscan.io/mainnet/transaction/0.0.10571514@1796470352.973270782) · Kashf's ENS name: `kashf.eth` on Sepolia ENSv2 ([its records](https://sepolia.etherscan.io/tx/0xabd4a76404af126e13245fc38e61bc2619ac71e9a89f3534d81930f69eb03549)) · ERC-8004 agent 11770 on Sepolia ([registration](https://sepolia.etherscan.io/tx/0xf33d91b634ab082a7f26c02161e0a3083e6bbc60d2e3b010b21ab54de90b932b))

### For judges: verify in 60 seconds

1. In a browser, with nothing to install, open [kashf.dev/?account=0.0.10976309](https://kashf.dev/?account=0.0.10976309). This is the builder's wallet, which bought a statement on mainnet as a labelled test. The page reads ATTEST #1 from HCS, gathers the same facts from the mirror node and rebuilds the statement with the same engine. Expect **"Rebuilt here. Same hash."** and **"✓ 64 of 64 characters equal"**.
2. In a terminal, rebuild Kashf's own mainnet statement (Node 22.23.4+ and pnpm):

   ```sh
   git clone https://github.com/farouk-allani/kashf.git && cd kashf && pnpm install
   cd packages/mirror && node --env-file=../../.env.example scripts/live.ts mainnet 0.0.10976409 --to 2026-12-05T19:00:00Z
   ```

   Expect `partial: no` and `hash 5b2d3e4161485ac8b76f684afac01c8c35ab9ed1480557cadd3ac0a2403f0bec`.

## The problem

Agents earn money now, and much of what is reported as agent revenue is not revenue. Artemis estimated in Dec 2025 that about 48% of x402 transactions and 81% of x402 volume were gamed, mostly by self-dealing. Hedera mainnet shows the same pattern. Before the event (Dec 2, 2026), we read every x402 payment settled through the two documented Hedera facilitators, Blocky402 and Launa, from Jun 11 to Nov 27, 2026:

- about **85 payments**, for about a dozen sellers;
- on Blocky402, **45 of 49** payments with an identifiable buyer came from an account linked to the seller: created by it, created by the same non-hub account, or within 3 hops of creation;
- every payment with no link found, ever, adds up to **about $2.62 USDC + 0.06 HBAR**, and 27 of those 31 payments are one buyer paying one seller.

Most of the related payments were probably builders testing, which is normal. The problem is that a total that mixes them in looks like revenue. Anyone who rewards an agent's revenue has to separate them: a buyer, a directory, a lender, an incentive program or a hackathon judge. Doing that by hand is slow. And a ledger an agent writes about itself proves nothing, because the same agent wrote it.

Hedera makes the check possible from public data. For free, the mirror node tells you who created every account (the payer of its creation transaction), which accounts share a public key, and every transfer.

<!-- T3.3: the study re-run with `kashf study` across both facilitators, with the hackathon period (Dec 3 onward) shown separately, replaces the numbers above. -->

## How it works

```text
customer agent (its own Hedera account S)
  │ POST /v1/statement {account: S, from, to, network}
  ▼
api ── 402 PAYMENT-REQUIRED: price from the transaction count (mainnet USDC or HBAR, testnet USDC) ──► customer
customer pays from S with its own x402 client ── PAYMENT-SIGNATURE ──► api ──► facilitator /verify
api: the payer must be S (the payment is the consent)
api: paid retry? an ATTEST for S, same request, < 10 min old → rebuild it, same hash → return it, never settle
api ──► mirror node: S's transactions in the period + creators, hubs, keys, funding, round trips   (packages/mirror)
api ──► buildStatement(facts) ──► statement + sha256 hash                                         (packages/books, pure)
api ──► facilitator /settle ──► HCS kashf-attestations: ATTEST {subject, period, asOf, totals, hash, payTx}
api ──► customer: statement, hash, links to the settlement, the ATTEST and the page
daily: buildStatement(Kashf's own account) ──► HCS kashf-ledger: ENTRY per line, DAILY per day
page / anyone ──► read the ATTEST ──► same facts from the mirror node ──► buildStatement ──► same hash? ✓ / list of differences
```

`packages/books` is pure: no network, no files, no clock, no randomness (lint rule and test). The API, the worker, the CLI and the page in the browser all call the same `buildStatement` on the same facts. That is why a statement can be rebuilt by anyone, and why the page can check a published hash with no server in between.

## Signals and parameters

| Signal             | How it is read (mirror node)                                                                                                  | Parameter                                                                   |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| Declared perimeter | The payer is the subject itself (or, with ENS, an account the entity's name lists with signed consent) → internal, eliminated |                                                                             |
| Creation lineage   | Creator = payer of the account's creation transaction; walk both sides up to 3 hops; stop at hubs                             | 3 hops; a hub created ≥ 25 accounts before `asOf`                           |
| Shared public key  | `/api/v1/accounts?account.publickey=<key>`                                                                                    | current keys                                                                |
| Funding            | The payer received value from the subject's perimeter or its creators before it paid                                          | 7 days before, one hop                                                      |
| Round trip         | Value went back from the subject to the payer after it paid                                                                   | 7 days after, up to `asOf` (method `kashf-2`)                               |
| Sale vs transfer   | A transaction paid by a known facilitator fee payer is an x402 sale; anything else is a transfer                              | mainnet: Blocky402, Launa; testnet: Blocky402, h402 (from Dec 5, 19:00 UTC) |

Columns: a linked sale is a **related-party receipt**; a linked transfer from a creator is **owner capital**; a sale with no link found within 3 hops is **external revenue**; an unlinked plain transfer is an **other receipt**, never revenue. Outgoing value is a **cost**, or **drawings** when it goes back to a creator. Network fees are costs. **Distinct customers** groups external payers that are linked to each other, so 27 payments from one buyer make one customer. Each statement carries its method (`kashf-1`, `kashf-2` adds the round trip) and its parameters, and is rebuilt with the method it was published under.

## Economic model

|                                 |                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Price**                       | $0.10 + $0.02 per 100 transactions in the period, capped at $1.00. On mainnet the agent pays in USDC or HBAR; the HBAR price comes from the network exchange rate at quote time. Testnet is paid in testnet USDC, never free, and reported apart. A quote is free: `GET /v1/quote`.                                                                                                                                                                                   |
| **Variable cost per statement** | Mirror-node reads are free. The facilitator pays the settlement fee. Kashf pays for its HCS messages: one ATTEST and the ledger ENTRYs for the sale and for the ATTEST's fee. Measured on mainnet: 0.005–0.008 HBAR per message, about **$0.001 per statement** at $0.046 per HBAR.                                                                                                                                                                                   |
| **Margin**                      | About 99% at the $0.10 floor, before fixed costs.                                                                                                                                                                                                                                                                                                                                                                                                                     |
| **Fixed costs**                 | Mainnet setup, paid once: USDC association 1.0412 HBAR and two topics at 0.6247 HBAR each, about $0.11 in total. Hosting: serverless API and a static page on Vercel.                                                                                                                                                                                                                                                                                                 |
| **Capital**                     | 200 HBAR + 2 USDC from the builder's wallet, shown in Kashf's own books as owner capital. No top-ups after launch.                                                                                                                                                                                                                                                                                                                                                    |
| **Operating limits**            | The deployed service signs mainnet transactions on its own only inside caps the builder approved: at most 500 HCS messages a day, one cap shared by the API and the worker and read back from the topics after a restart. Even at the cap, about 4 HBAR a day, the capital lasts more than 40 days.                                                                                                                                                                   |
| **Who pays after the event**    | Sellers who want a "verified external revenue, last 30 days" badge that buyers and directories can check (attestations are meant to expire after 30 days, so sellers come back). Directories and marketplaces that rank by revenue. Lenders who underwrite agents. Incentive programs that pay only for real usage. When the seller pays for its own statement there is a conflict of interest, so every line is rebuildable from public data and the method is open. |

## Hedera services

| Service                                                   | What Kashf does with it                                                                                                                                                            | Evidence                                                                                                                                                                  |
| --------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| x402 on Hedera, Blocky402 facilitator (mainnet)           | Sells statements behind `POST /v1/statement`, x402 v2, USDC or HBAR, `@x402/*` 2.32.0                                                                                              | [mainnet settlement](https://hashscan.io/mainnet/transaction/0.0.10571514@1796470352.973270782)                                                                           |
| x402 on Hedera, Blocky402 and h402 facilitators (testnet) | The same route, paid in testnet USDC                                                                                                                                               | [Blocky402](https://hashscan.io/testnet/transaction/0.0.7162784@1796476061.713314374) · [h402](https://hashscan.io/testnet/transaction/0.0.11722455@1796494248.710653755) |
| Consensus Service: `kashf-attestations`                   | One ATTEST per paid statement: subject, period, `asOf`, totals per column, hash, settlement                                                                                        | [topic](https://hashscan.io/mainnet/topic/0.0.10976414) · [ATTEST #1](https://hashscan.io/mainnet/transaction/0.0.10976409@1796470417.118173583)                          |
| Consensus Service: `kashf-ledger`                         | Kashf's own books: an ENTRY per line, a DAILY per UTC day, each checkable against a rebuild                                                                                        | [topic](https://hashscan.io/mainnet/topic/0.0.10976415) · [DAILY 2026-12-04](https://hashscan.io/mainnet/transaction/0.0.10976409@1796470567.097815475)                   |
| Mirror node                                               | The account graph: creators (payer of the creation transaction), hubs, accounts sharing a key (`account.publickey`), funding windows, every transfer; topic reads for verification | the rebuild commands above                                                                                                                                                |
| Token Service                                             | USDC (`0.0.456858`) association so Kashf can be paid in USDC                                                                                                                       | [association](https://hashscan.io/mainnet/transaction/0.0.10976409@1796382634.670673992)                                                                                  |
| Accounts                                                  | Kashf's mainnet account, ECDSA with its EVM alias (needed for ENSIP-28), created by the builder's wallet with the owner capital                                                    | [creation](https://hashscan.io/mainnet/transaction/0.0.10976309@1796382427.401446640)                                                                                     |

SDK: `@hiero-ledger/sdk` 2.90.1, the version `@x402/hedera` 2.32.0 pins, one copy in the workspace.

### Hedera Most Profitable Agent: requirement → evidence

Status on Dec 5, 2026, 19:00 UTC.

| Requirement                                                     | Evidence                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Own Hedera account that earns and spends                        | [0.0.10976409](https://hashscan.io/mainnet/account/0.0.10976409): receives statement fees, pays for its HCS messages, its USDC association and its topics                                                                                                                                                                                                                                                                                                                      |
| At least one payment received for work done                     | Mainnet: one paid statement so far, the builder's labelled test, booked as related, not revenue. Testnet: 6 payments booked as external from 3 distinct customers by Dec 6 (payments #5–#8 above, then the Dec 6 update)                                                                                                                                                                                                                                                       |
| At least one payment for its own inputs                         | Kashf buys the note on each paid statement from Rhizo, another team's x402 inference seller, for 0.003 USDC: first mainnet purchase [0.0.10571514@1796507418.531677142](https://hashscan.io/mainnet/transaction/0.0.10571514@1796507418.531677142) (mainnet). Rhizo was checked first with Kashf's own rules (no link found within 3 hops, never a customer), and the purchases show as costs in Kashf's books. Kashf also pays the network for every HCS message it publishes |
| Revenue and cost ledger for the demo period, on HashScan        | [`kashf-ledger`](https://hashscan.io/mainnet/topic/0.0.10976415) and [Kashf's own books](#kashfs-own-books), every line linked                                                                                                                                                                                                                                                                                                                                                 |
| Revenue from counterparties other than the builder              | Testnet: 0.84 USDC from 3 distinct outside customers (Dec 6; 0.64 USDC from 2 on Dec 5). Mainnet: none yet. The builder's own payments are in the related column on both networks                                                                                                                                                                                                                                                                                              |
| Public repo; README with setup, architecture and economic model | This README: [run from zero](#run-from-zero), [how it works](#how-it-works), [economic model](#economic-model)                                                                                                                                                                                                                                                                                                                                                                 |
| Demo video showing the agent earning and spending               | On the ETHGlobal project page                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Extra: mainnet                                                  | Live at [api.kashf.dev](https://api.kashf.dev) since Dec 5                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Extra: earning from other teams' agents                         | 3 distinct customers on testnet                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Extra: ledger published on HCS                                  | [`kashf-ledger`](https://hashscan.io/mainnet/topic/0.0.10976415): ENTRY and DAILY messages; each DAILY carries the hash of that day's statement, so a rebuild can check it                                                                                                                                                                                                                                                                                                     |
| Extra: discoverable                                             | ENSIP-26 agent records on `kashf.eth`; h402 merchant #8 (listing pending verification)                                                                                                                                                                                                                                                                                                                                                                                         |
| Extra: onchain identity                                         | ERC-8004 agent 11770 on Sepolia ([registration](https://sepolia.etherscan.io/tx/0xf33d91b634ab082a7f26c02161e0a3083e6bbc60d2e3b010b21ab54de90b932b)), linked from `kashf.eth` by an ENSIP-25 record ([record](https://sepolia.etherscan.io/tx/0x61082122fc7d56232db9b1aa4b0070cc969bdbc50c646205f67a6040a714ad19))                                                                                                                                                             |

## ENS: the name defines the reporting entity

An agent economy needs three steps: **find** an agent, **verify** it, **pay** it. ENS already covers finding (ENSIP-26 agent endpoints) and paying (ENSIP-31 payment preference). Kashf is the **verify** step, and ENS answers the question every set of books starts with: whose books are these? The accounts a name lists with signed consent (draft ENSIP-28) form one reporting entity. Payments between them are eliminated, as in consolidated accounts, and a linked account the name does _not_ list is shown as an undeclared related party. Without the name, Kashf can only book one account at a time.

<!-- T3.1: find → verify → pay walkthrough, the consolidated demo-entity statement from kashf-demo.eth, and the `kashf` record written after a paid statement go here, with an entity diagram. -->

| Name (Sepolia ENSv2)                    | What it holds                                                                                                                                                                                                                                                                                                                                                                                                                                       | Evidence                                                                                                                                                                                                                              |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `kashf.eth` (Kashf)                     | alias, description, avatar, url; `agent-context`, `agent-endpoint[x402]` = `https://api.kashf.dev/v1/statement`, `agent-endpoint[web]` = `https://kashf.dev` (draft ENSIP-26); `payment-preference`: USDC, then HBAR, on Hedera mainnet, chain 295 (draft ENSIP-31); Kashf's testnet account under `accounts[296]` with consent signed by its Hedera key (draft ENSIP-28); an `agent-registration` record for ERC-8004 agent 11770 (draft ENSIP-25) | [records](https://sepolia.etherscan.io/tx/0xabd4a76404af126e13245fc38e61bc2619ac71e9a89f3534d81930f69eb03549) · [ENSIP-25 record](https://sepolia.etherscan.io/tx/0x61082122fc7d56232db9b1aa4b0070cc969bdbc50c646205f67a6040a714ad19) |
| `kashf-demo.eth` (labelled demo entity) | its seller and treasury on Hedera testnet under `accounts[296]`, each consent signed by that account's own Hedera key; a grant that lets Kashf write one text record, `kashf`, and nothing else (Enhanced Access Control)                                                                                                                                                                                                                           | [accounts](https://sepolia.etherscan.io/tx/0x4b01a3fc8ed859a540ad7f507265c78ac1fdef7f8f9056314e0f1a7b10626f6e) · [grant](https://sepolia.etherscan.io/tx/0xdae15b0551f71716ee8f2194eb95fea631100d2314e41e8c590e389396ac327f)          |

### ENS: requirement → evidence

| Requirement or ask                   | Evidence                                                                                                                                                                                                                                                                                                                                                                    |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ENS obviously improves identity      | The name decides which accounts are one entity (above); the demo entity's two accounts are read from its name, with consent checked                                                                                                                                                                                                                                         |
| Names on ENSv2, resolving            | `kashf.eth` and `kashf-demo.eth` on Sepolia ENSv2, each on its own PermissionedResolver, read back through the UniversalResolver                                                                                                                                                                                                                                            |
| Enhanced Access Control              | One-key grant of `kashf` on the demo entity's resolver: Kashf's `kashf` write [succeeds](https://sepolia.etherscan.io/tx/0x3c9d24bc563b2ae643bad030c7f94dd4bec1286581d732c96538e793a6c3922e), its write to `agent-context` [reverts](https://sepolia.etherscan.io/tx/0xa67abb329f421fe8468e0bfb8987bda5491c40f99c1c5c7f7f03b6222b93a567) with `EACUnauthorizedAccountRoles` |
| Implements draft ENSIP-26            | Agent records on `kashf.eth`                                                                                                                                                                                                                                                                                                                                                |
| Implements draft ENSIP-28            | Hedera accounts (EVM aliases, chain 296) with EIP-712 consent signed by Hedera keys; a consent replayed on another name fails (`signature mismatch`), checked in `packages/ens` tests against the spec's own type hash and domain separators                                                                                                                                |
| Implements draft ENSIP-31            | Kashf's payment preference, encoded per the spec (ERC-7930 addresses; the spec's 62-byte example is a test)                                                                                                                                                                                                                                                                 |
| Implements draft ENSIP-25 + ERC-8004 | Agent 11770 in the Sepolia IdentityRegistry ([registration](https://sepolia.etherscan.io/tx/0xf33d91b634ab082a7f26c02161e0a3083e6bbc60d2e3b010b21ab54de90b932b), [agentURI](https://sepolia.etherscan.io/tx/0x362b21c2bd493c78eb97e4a3c0ee3fbad45b2178b55e14ea7ec2b597c94edbea)); `kashf.eth` confirms it, and the registration file lists the same entry back              |
| No hard-coded values                 | Names, resolvers and addresses come from configuration; a test fails on an account ID, topic ID, `0x` address or `.eth` name in code                                                                                                                                                                                                                                        |

## Integrations

Any x402 client on Hedera can buy a statement. The agent pays from the account it wants booked:

```ts
import { PrivateKey } from "@hiero-ledger/sdk";
import { x402Client } from "@x402/core/client";
import { wrapFetchWithPayment } from "@x402/fetch";
import { createClientHederaSigner } from "@x402/hedera";
import { ExactHederaScheme } from "@x402/hedera/exact/client";

const signer = createClientHederaSigner(myAccount, PrivateKey.fromStringECDSA(myKey), {
  network: "hedera:mainnet",
});
const pay = wrapFetchWithPayment(
  fetch,
  new x402Client().register("hedera:mainnet", new ExactHederaScheme(signer)),
);
const res = await pay("https://api.kashf.dev/v1/statement", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({
    account: myAccount,
    from: "2026-12-03T00:00:00Z",
    to: new Date().toISOString(),
    network: "mainnet",
  }),
});
const { statement, hash, links } = await res.json(); // links: settlement, ATTEST, page
```

Free routes: `GET /v1/quote` (the price before paying), `GET /v1/attestations/<account>` (every ATTEST for an account) and `GET /v1/badge/<account>.svg`, a README badge that links to the latest ATTEST:

```md
[![Kashf statement](https://api.kashf.dev/v1/badge/<account>.svg)](https://kashf.dev/?account=<account>)
```

Testnet: the same routes on `https://api.testnet.kashf.dev`, with `"network": "testnet"`.

## Results

Measured on Dec 5, 2026. Every number below comes from a command or a public mirror-node read, and every line links to HashScan. Testnet is reported apart from mainnet and never added to it.

### Kashf's own books

Kashf runs its own engine on its own account and publishes the result on its `kashf-ledger` topic. The statement below covers each account from its creation to `asOf` 2026-12-05T19:00:00Z.

|                                                | Mainnet                                                                                        | Testnet                                                                                         |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Account                                        | [0.0.10976409](https://hashscan.io/mainnet/account/0.0.10976409)                               | [0.0.11726638](https://hashscan.io/testnet/account/0.0.11726638)                                |
| External revenue (no link found within 3 hops) | 0                                                                                              | **0.64 USDC** from **2 distinct customers** (4 payments)                                        |
| Related-party receipts (not revenue)           | 0.10 USDC: the builder's own labelled test                                                     | 0.50 USDC: the builder's own labelled tests (5 payments)                                        |
| Owner capital                                  | 200 HBAR + 2 USDC                                                                              | 20 HBAR                                                                                         |
| Other receipts (not revenue)                   | 0.00000001 HBAR (an unsolicited 1-tinybar transfer)                                            | 0                                                                                               |
| Costs                                          | 2.3557 HBAR (USDC association, two topic creations, HCS messages)                              | 2.4251 HBAR (USDC association, two topic creations, HCS messages)                               |
| Net (external revenue − costs, per asset)      | −2.3557 HBAR · 0 USDC                                                                          | −2.4251 HBAR · +0.64 USDC                                                                       |
| Lines                                          | 19 (owner 2, related 1, other 1, cost 15)                                                      | 35 (external 4, related 5, owner 1, cost 25)                                                    |
| Statement hash                                 | `5b2d3e4161485ac8b76f684afac01c8c35ab9ed1480557cadd3ac0a2403f0bec`                             | `c82e9b8d7f1a00ed1e64aadfa7728abff1c699058427b36c87dd50dd5644c9d1`                              |
| Ledger on HCS                                  | [kashf-ledger 0.0.10976415](https://hashscan.io/mainnet/topic/0.0.10976415): 9 ENTRY + 1 DAILY | [kashf-ledger 0.0.11726640](https://hashscan.io/testnet/topic/0.0.11726640): 10 ENTRY + 1 DAILY |

On mainnet, Kashf's only sale so far is the builder's labelled 0.10 USDC test, and Kashf's own engine books it as related, not as revenue ([its ENTRY](https://hashscan.io/mainnet/transaction/0.0.10976409@1796470573.788898617), `"column":"related"`). The mainnet balance matches the statement: 197.6443 HBAR = 200 − 2.3557 + 0.00000001, and 2.10 USDC = 2 + 0.10.

Rebuild either hash yourself (read-only, public mirror node, about 10 seconds):

```sh
pnpm install
cd packages/mirror
node --env-file=../../.env.example scripts/live.ts mainnet 0.0.10976409 --to 2026-12-05T19:00:00Z
node --env-file=../../.env.example scripts/live.ts testnet 0.0.11726638 --to 2026-12-05T19:00:00Z
```

The last line of each run prints the hash in the table.

**Update, Dec 6** (`asOf` 2026-12-06T13:00:00Z, same command with `--to 2026-12-06T13:00:00Z`):

|                                                | Mainnet                                                            | Testnet                                                            |
| ---------------------------------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------ |
| External revenue (no link found within 3 hops) | 0                                                                  | **0.84 USDC** from **3 distinct customers** (6 payments)           |
| Related-party receipts (not revenue)           | 0.10 USDC (the builder's labelled test)                            | 1.20 USDC (12 payments)                                            |
| Costs                                          | 2.3665 HBAR + 0.003 USDC (the first note bought from Rhizo)        | 2.6725 HBAR + 0.018 USDC (notes bought from Rhizo)                 |
| Statement hash                                 | `2613d78d9a361e91ff1e499bf7f917658d1dad7579d252a4470cc417eb789bbd` | `d9b8459d33a9c61a1cf7d2c64b6bd304ef383a4e5941a9cd7360567b3f90ae6f` |

### Paid statements

Each paid statement is about the account that paid for it (the payment is the consent), and Kashf publishes one ATTEST for it on `kashf-attestations` ([mainnet 0.0.10976414](https://hashscan.io/mainnet/topic/0.0.10976414), [testnet 0.0.11726639](https://hashscan.io/testnet/topic/0.0.11726639)). Outside agents are named by role here, never by account ID. The last column is where Kashf's own books put the payment.

| #   | Network     | When (UTC)  | Paid by                                                                   | Price     | Settlement                                                                            | ATTEST · statement hash                                                                                  | In Kashf's books |
| --- | ----------- | ----------- | ------------------------------------------------------------------------- | --------- | ------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- | ---------------- |
| 1   | **mainnet** | Dec 5 11:32 | the builder's own wallet (labelled test)                                  | 0.10 USDC | [HashScan](https://hashscan.io/mainnet/transaction/0.0.10571514@1796470352.973270782) | [ATTEST #1](https://hashscan.io/mainnet/transaction/0.0.10976409@1796470417.118173583) · `0b07f357…f367` | related          |
| 2   | testnet     | Dec 4 17:17 | the builder's testnet account (labelled test)                             | 0.10 USDC | [HashScan](https://hashscan.io/testnet/transaction/0.0.7162784@1796404672.470041227)  | [ATTEST #2](https://hashscan.io/testnet/transaction/1796404688.614880544) · `2b3d972a…315b`              | related          |
| 3   | testnet     | Dec 5 09:21 | the builder's testnet account (labelled test)                             | 0.10 USDC | [HashScan](https://hashscan.io/testnet/transaction/0.0.7162784@1796462506.989718236)  | [ATTEST #3](https://hashscan.io/testnet/transaction/1796462520.720486104) · `67c30f62…2b42`              | related          |
| 4   | testnet     | Dec 5 11:13 | the builder's testnet account (labelled test)                             | 0.10 USDC | [HashScan](https://hashscan.io/testnet/transaction/0.0.7162784@1796469202.391963391)  | [ATTEST #4](https://hashscan.io/testnet/transaction/1796469216.271315104) · `a8b3fb9b…822e`              | related          |
| 5   | testnet     | Dec 5 13:07 | outside agent A                                                           | 0.10 USDC | [HashScan](https://hashscan.io/testnet/transaction/0.0.7162784@1796476061.713314374)  | [ATTEST #5](https://hashscan.io/testnet/transaction/1796476073.399363970) · `301220d3…27e4`              | **external**     |
| 6   | testnet     | Dec 5 13:08 | outside agent A                                                           | 0.10 USDC | [HashScan](https://hashscan.io/testnet/transaction/0.0.7162784@1796476118.415490804)  | [ATTEST #6](https://hashscan.io/testnet/transaction/1796476128.719178276) · `f3fff8f7…9b4c`              | **external**     |
| 7   | testnet     | Dec 5 15:58 | outside agent B                                                           | 0.22 USDC | [HashScan](https://hashscan.io/testnet/transaction/0.0.7162784@1796486284.818660855)  | [ATTEST #7](https://hashscan.io/testnet/transaction/1796486295.463325474) · `b1f27a62…d384`              | **external**     |
| 8   | testnet     | Dec 5 15:58 | outside agent B, same request 10 s later                                  | 0.22 USDC | [HashScan](https://hashscan.io/testnet/transaction/0.0.7162784@1796486294.569133869)  | [ATTEST #8](https://hashscan.io/testnet/transaction/1796486304.535099130) · `b1f27a62…d384` (same)       | **external**     |
| 9   | testnet     | Dec 5 16:20 | the builder's testnet account (labelled test)                             | 0.10 USDC | [HashScan](https://hashscan.io/testnet/transaction/0.0.7162784@1796487617.017251890)  | [ATTEST #9](https://hashscan.io/testnet/transaction/1796487628.497162104) · `c34be7d8…b68c`              | related          |
| 10  | testnet     | Dec 5 18:10 | the builder's testnet account (labelled test), through h402's facilitator | 0.10 USDC | [HashScan](https://hashscan.io/testnet/transaction/0.0.11722455@1796494248.710653755) | [ATTEST #10](https://hashscan.io/testnet/transaction/1796494268.066798935) · `482b5fe2…85b7`             | related          |

Message #1 on the testnet topic is not a sale: it is the worst-case ATTEST written by the HCS size test on Dec 4.

Payments #7 and #8 are one agent asking twice for the same statement, 10 seconds apart, before Kashf had a retry rule. It was charged twice for one statement. The retry rule below now prevents a second charge.

Outside agents A and B are not linked to each other or to Kashf within 3 hops, so they count as 2 distinct customers.

### A paid retry is never charged twice

Since Dec 5, when an agent asks again for a statement it paid for in the last 10 minutes (same payer, account, period and network), Kashf finds its own ATTEST on HCS. It then rebuilds that statement from the mirror node and checks the hash. It returns that statement with a `Kashf-Already-Paid` header. The new payment is verified but never settled ([`apps/api/src/retry.ts`](apps/api/src/retry.ts)).

Live check on testnet, Dec 5, with the builder's labelled testnet account:

| Call                                    | Reply                                                                                | On chain                                                                                                                                                           |
| --------------------------------------- | ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1                                       | HTTP 200 in 7.1 s, hash `c34be7d8…b68c`                                              | [settlement](https://hashscan.io/testnet/transaction/0.0.7162784@1796487617.017251890) + [ATTEST #9](https://hashscan.io/testnet/transaction/1796487628.497162104) |
| 2, same request, a newly signed payment | HTTP 200 in 1.5 s, same hash, `Kashf-Already-Paid: 0.0.7162784@1796487617.017251890` | nothing: the mirror node shows one transfer and one ATTEST                                                                                                         |

### Listed on a marketplace (testnet)

Kashf's testnet API is registered as merchant #8 on [h402](https://api.h402.007575.xyz/), a Hedera x402 marketplace. Its `POST /v1/statement` listing is waiting for h402's verification purchase, so it is not in the [public catalog](https://api.h402.007575.xyz/listings) yet. To be listed, the API:

- settles testnet payments through h402's facilitator, next to Blocky402's. A statement uses the facilitators in force at its own `asOf`, so the statements published before the change still rebuild to the same hash;
- prices an empty `{}` request as the marketplace's example input;
- declares Bazaar discovery metadata (`@x402/extensions` 2.32.0), with the input schema taken from the API's own request schema;
- serves the merchant challenge at [`/.well-known/market-challenge`](https://api.testnet.kashf.dev/.well-known/market-challenge).

Payment #10 above is the builder's labelled test through h402's facilitator.

### The demo entity (labelled fixture, Hedera testnet)

A labelled demo entity puts a line in every column. It has a seller and a treasury that it declares, a related account the treasury created and the entity does not declare, and an outside buyer created by a different account. Each buyer pays the seller once over x402 in testnet HBAR. Kashf's statement for the seller plus the treasury: 12 lines, hash `9a1ee0a43966687e53e6345be6620b7530eb1a5a09e4fb1c962b012df8f7f0d6`.

| Column                | Line                                                                                                                                                                                                             | Why                                                                                        |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| external              | [sale from the outside buyer](https://hashscan.io/testnet/transaction/0.0.7162784@1796485653.562031741)                                                                                                          | no link found within 3 hops                                                                |
| related               | [sale from the related account](https://hashscan.io/testnet/transaction/0.0.7162784@1796485643.690901739)                                                                                                        | lineage: created by the treasury, which the owner created; funding: the treasury funded it |
| internal (eliminated) | [treasury → seller, 1 HBAR](https://hashscan.io/testnet/transaction/0.0.11746292@1796485185.858230429) and [the sweep back, 0.2 HBAR](https://hashscan.io/testnet/transaction/0.0.11746291@1796485189.063272823) | both accounts are declared by the entity                                                   |
| owner                 | 2 × 5 HBAR from the owner                                                                                                                                                                                        | the owner created the seller                                                               |
| cost                  | network fees and the 2 HBAR that created the related account                                                                                                                                                     | outgoing                                                                                   |

<!-- T3.1: the same entity resolved from its ENS name (ENSIP-28 accounts with consent) and the consolidated statement go here. -->

## Limits

- "No link found within 3 hops" is not proof of independence. Withdrawals from an exchange, or two people who know each other, leave no link on chain.
- Related is not wrongdoing. Tests, owner funding and treasuries are normal; Kashf puts them in the right column.
- Hubs (creators of 25+ accounts) are skipped, so a real link through a big creator can be missed.
- Public keys are read as they are now. A key rotation can change the shared-key signal; the rebuild reports such drift instead of hiding it.
- The study covers two documented facilitators on mainnet, Jun 11–Nov 27, 2026. Testnet and self-hosted facilitators are not counted. Most related payments were probably builders testing.
- Kashf competes in the same track as its customers. Disclosed; the method is open; every line is recomputable; Kashf never ranks anyone.
- Every payment Kashf receives is classified by Kashf's own engine, including the builder's test payments, and shown.
- Testnet revenue is shown apart from mainnet revenue and never added to it.
- ENSIP-25, 26, 28 and 31 are drafts: Kashf implements draft ENSIP-25, 26, 28 and 31. The demo entity (Sepolia + Hedera testnet) is a labelled fixture.
- A round trip is seen only up to `asOf`: value sent back later shows in a later statement.
- Only payments settled by a known facilitator fee payer count as sales. A statement that hits its mirror-node request budget says `partial` and lists the checks it skipped.

### Not built yet (Dec 5)

- The adaptive policy (price, spending and wind-down from Kashf's balance and runway), and a runtime check of the balance floor.
- The `kashf` CLI (`statement`, `verify`, `study`); until then, rebuild with the commands above or on the page.
- The Hedera Agent Kit plugin and the MCP server (the packages are placeholders).

## Run from zero

Requirements: Node 22.23.4+ or 24.22.1+ (`.nvmrc`: 24.23.0), pnpm 9+.

```sh
git clone https://github.com/farouk-allani/kashf.git && cd kashf
pnpm install
pnpm check                      # typecheck, eslint, prettier, vitest (700+ tests, no network)
```

Read-only, no account needed: the two rebuild commands in [Kashf's own books](#kashfs-own-books). The page is live at [kashf.dev](https://kashf.dev). To run it locally, copy `.env.example` to `.env` and set Kashf's public account and topic IDs from the tables above (`KASHF_MAINNET_ID`, `MAINNET_ATTEST_TOPIC_ID`, `MAINNET_LEDGER_TOPIC_ID` and their testnet twins). Then run `pnpm --filter @kashf/web dev` and open http://localhost:5173. The page reads everything from the public mirror node.

To run your own seller on testnet, fill `.env` with your own testnet account (ECDSA, created with its EVM alias) and topics. `.env.example` documents each variable. Then:

```sh
pnpm --filter @kashf/api dev    # API on http://localhost:4600
pnpm --filter @kashf/worker once  # one pass of the seller's own books on its kashf-ledger topic
```

Keys stay in `.env`, which git ignores; a pre-commit hook (`scripts/check-secrets.sh`) refuses a commit that contains one.

## New work and reused code

Everything in this repo was written during the event (Dec 3–6, 2026), one commit per step. Reused, as published libraries: `@hiero-ledger/sdk` 2.90.1, `@x402/core`, `@x402/express`, `@x402/fetch`, `@x402/hedera` and `@x402/extensions` 2.32.0, Express 5, zod 4, viem 2.58, `@noble/hashes`, React 19, TanStack Query, Vite, Tailwind and Vitest. Prior research, not in this repo: the Hedera x402 study script used on Dec 2, 2026 for [the problem](#the-problem) (read-only, public mirror node). The page's look takes visual direction from a site in Framer's public gallery; no code was copied.

## Inspiration

Hedera's Dec 2 workshop: when agents' revenue is judged, someone has to check, by hand, whether payments come from related accounts. Kashf makes that check a public, rebuildable statement.

## AI usage

Built with Claude Code as a coding assistant. What the AI generated and what the builder decided, wrote or reviewed is listed task by task in [`docs/AI_USAGE.md`](docs/AI_USAGE.md). Commits carry no AI co-author line; that file is the disclosure.
