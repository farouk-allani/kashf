# Spike T1.5: Kashf's HCS topics on Hedera testnet

Kashf's two topics (`kashf-attestations`, `kashf-ledger`), the largest ATTEST it can publish, the mirror-node read-back, and a customer-owned topic Kashf may also write to. `@hiero-ledger/sdk` 2.90.1, testnet only. IDs and keys come from the repo's `.env`; the scripts write new IDs and the new key there and never print a key.

```
pnpm --filter @kashf/spike-hcs attest-size       # no network: worst-case ATTEST size
pnpm --filter @kashf/spike-hcs topics            # KASHF testnet account + its two topics (idempotent)
pnpm --filter @kashf/spike-hcs publish-attest    # worst-case ATTEST, then read back (idempotent by payTx)
pnpm --filter @kashf/spike-hcs customer-topic    # 1-of-2 KeyList topic: Kashf, customer, outsider
```

## What it showed (Dec 4, 2026)

| Question                                         | Answer                                                                                                                                                                                                                                                                                                           |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Does the worst-case ATTEST fit in 1000 bytes?    | Only if the entity name is bounded. Largest IDs, 3 assets × 3 columns at 20 digits, nanosecond timestamps: **796 bytes without `entity`, 936 bytes with a 128-character name, 1063 bytes with a 255-character name** (refused by the guard). So the ATTEST carries entity names of at most 128 characters.       |
| Kashf-only topics?                               | Yes. KASHF (ECDSA, created with its EVM alias) creates and pays for both topics; the mirror shows submit key, admin key and auto-renew account = KASHF.                                                                                                                                                          |
| Publish and read back?                           | ATTEST of 936 bytes, one chunk (`setMaxChunks(1)`), sequence 1, payer KASHF: [HashScan](https://hashscan.io/testnet/transaction/0.0.11726638@1796378278.957022735). The mirror returned it after ≤ 3.8 s; base64-decoded JSON equals what was sent. A second run finds the `payTx` and sends nothing.            |
| Pagination?                                      | `links.next` is a path relative to the mirror host. With `limit=1`, 1 message took 2 pages and 2 messages took 3 (the last page is empty with `next: null`).                                                                                                                                                     |
| Customer topic, `KeyList([customer, kashf], 1)`? | Created and owned by the customer (admin key: customer). Kashf submits: SUCCESS, seq 1. Customer: SUCCESS, seq 2. Outsider: **`INVALID_SIGNATURE`**, [rejected at consensus](https://hashscan.io/testnet/transaction/0.0.4866229@1796378418.920035715). [Topic](https://hashscan.io/testnet/topic/0.0.11726704). |

Notes:

- The mirror node rejects `sequencenumber=gt:0` (HTTP 400, "Invalid parameter: sequencenumber"). Read from the start without the filter; use `gt:N` only for N ≥ 1.
- The outsider's submit reaches consensus before it fails, so the outsider still pays the fee. The submit key is checked at consensus, not at precheck.
- The mirror shows a KeyList submit key as `_type: "ProtobufEncoded"`, not as the list. To show "customer or Kashf may write" on the page, decode the protobuf key.
- The payer of a message is the fee payer (`payer_account_id`), which is also the signer here. For a customer topic, `payer_account_id` tells whose pen wrote each line.
