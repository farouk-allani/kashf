# Spike T1.3: the mirror-node facts behind Kashf's books

What the books engine needs from Hedera's public mirror node: who created an account, whether that creator is a hub, which accounts share a public key, and who funded a payer before it paid. Here those facts are gathered and timed on real accounts. Fetch only, at most 20 requests per second; IDs and URLs come from the repo's `.env` or the command line. Mainnet output is anonymized (`acct-N`), and no third-party mainnet ID is in this folder.

```
pnpm --filter @kashf/spike-mirror facts -- testnet env:TESTNET_OPERATOR_ID 0.0.x ...   # per-account facts
pnpm --filter @kashf/spike-mirror facts -- mainnet env:FAROUK_MAINNET_WALLET_ID 0.0.x ...
pnpm --filter @kashf/spike-mirror alias                                               # testnet: 2 lazily created accounts
pnpm --filter @kashf/spike-mirror pass -- mainnet 0.0.x --last 100 [--record logs/raw.json]
pnpm --filter @kashf/spike-mirror pass -- mainnet x --replay fixtures/mainnet-pass-100tx.anon.json
node src/fixture.ts logs/raw.json fixtures/<name>.json [--keep-real]                 # anonymize a recording
```

## What it showed (Dec 4, 2026)

| Question                            | Answer                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Creator of a lazily created account | The rule holds. A transfer to an alias creates the account in a child record (`CRYPTOCREATEACCOUNT`, nonce 1) that shares the transfer's `transaction_id`, so its prefix is the payer. Shown on testnet for an EVM-address alias ([tx](https://hashscan.io/testnet/transaction/0.0.11711776@1796378290.917189257)) and a public-key alias ([tx](https://hashscan.io/testnet/transaction/0.0.11711776@1796378293.379857487)). In list results `parent_consensus_timestamp` is null, which is not needed. |
| Do lazy creations count for hubs?   | Yes: the payer's `transactiontype=CRYPTOCREATEACCOUNT` query lists both child records.                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Hollow accounts                     | A transfer to a bare EVM address makes a **hollow** account: EVM alias yes, key none, until its key signs a first transaction. The shared-key check has nothing to compare, and ENSIP-28 consent needs the key to sign.                                                                                                                                                                                                                                                                                 |
| `account.publickey` lookup          | The raw hex key works for both ECDSA (33-byte compressed) and ED25519 (32 bytes); the DER form is not needed. Only the current key is matched.                                                                                                                                                                                                                                                                                                                                                          |
| Hub count bounded by `asOf`         | Works with `timestamp=lte:{asOf}`, but see the 60-day windows below: the scan must also be bounded **below** by the creator's own `created_timestamp`, or a page cap stops it early.                                                                                                                                                                                                                                                                                                                    |
| Hub filter in practice              | On mainnet, Farouk's wallet and an unrelated x402 seller have the same creator (a wallet provider's account creator). Without the hub stop the two would look related; with ≥25 creations it is a hub and the walk stops there.                                                                                                                                                                                                                                                                         |
| Funding scan                        | One window per payer, covering 7 days before its earliest sale through its latest, then filtered per sale. It found the seller's own creator funding one of its payers (anonymized fixture).                                                                                                                                                                                                                                                                                                            |

### 60-day windows: the main mirror-node gotcha

For `account.id=` queries the mirror node scans one 60-day window per page and returns **empty pages that still carry a `links.next`**. This happens even with no timestamp filter: "the latest 100 transactions" came back as the 37 rows of the newest window. As a result:

- "latest N" has to keep paging until it has N rows;
- a scan with a page cap and no lower bound covers only cap × 60 days, so bound every scan below (`gte:` the account's `created_timestamp`);
- a scan back to an old creator's creation costs one request per 60 days of its age.

### Cost

| Run                                                         | Requests         | Time                                                                                   |
| ----------------------------------------------------------- | ---------------- | -------------------------------------------------------------------------------------- |
| `facts`, 3 testnet accounts                                 | 51               | 7.6 s                                                                                  |
| `facts`, 3 mainnet accounts                                 | 32               | 5.0 s                                                                                  |
| `pass`, mainnet seller, 100 transactions, 12 counterparties | 157 (budget 400) | 13.6 s at concurrency 8 · 22.7 s sequential · 97.6 s on the first, cold sequential run |
| `pass`, testnet account (9 transactions)                    | 29               | 4.5 s                                                                                  |

In the 100-transaction pass, **112 of 157 requests were hub scans, and 88 of those were empty 60-day pages**. Latency is the limit, not the 20 req/s pacer (≈140 ms per request when warm, ≈680 ms when cold), so concurrency helps. Since an account's creation count only grows, a cache of "a hub since T" (or "n creations up to T") per creator makes most of those scans one-time work.

## Fixtures

- `fixtures/mainnet-pass-100tx.anon.json`: every response of the 100-transaction mainnet pass. Anonymized: account IDs → `0.0.9000001…`, public keys → `anon-key-N`, EVM addresses and aliases → random values of the same shape, every timestamp shifted by one secret constant (intervals kept), hashes, memos and balances blanked. Facilitator fee payers, system accounts and token IDs stay. The mapping and the offset were never written down.
- `fixtures/testnet-pass-lazy-alias.json`: the same pass on Kashf's own testnet account that created the two lazy accounts. Real IDs and timestamps, keys and hashes still removed.
- `--replay` runs `pass.ts` from a fixture with no network. Both replays give the live run's numbers (same transactions, links and request count), so the fixtures are complete.
