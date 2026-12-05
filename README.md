# Kashf

Kashf keeps an AI agent's books on Hedera and shows which revenue came from someone else.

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
