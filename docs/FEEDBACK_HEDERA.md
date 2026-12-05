# Feedback for Hedera

Kashf sells statements of account over x402 on Hedera mainnet and testnet, reads the account graph from the mirror node, and publishes attestations and its own books on HCS. This is what we used, what worked and what cost us time, written Dec 5, 2026, during ETHGlobal Agentic Markets.

## What we used

- **x402 on Hedera:** `@x402/core`, `@x402/express`, `@x402/fetch`, `@x402/hedera` and `@x402/extensions` at 2.32.0, x402 v2. Facilitators: Blocky402 on mainnet and testnet, and h402's facilitator on testnet.
- **SDK:** `@hiero-ledger/sdk` 2.90.1: ECDSA accounts created with their EVM alias, USDC association, topic creation, topic messages.
- **HCS:** two topics with Kashf as admin and submit key: one ATTEST per paid statement, and Kashf's own books (an ENTRY per line, a DAILY per day).
- **Mirror node REST:** account info, the creation transaction of each account, `account.publickey`, transaction history per account, topic messages, the exchange rate.
- **HashScan** for every link in the README.

## What worked well

- **2.32.0 against Blocky402, first try.** An HBAR payment settled on testnet in about 3 seconds, and the mainnet `/supported` listed `exact` on `hedera:mainnet`. No API key, no account with the facilitator.
- **Metered prices.** A `DynamicPrice` gets the request adapter (`getBody()`), so the price can follow the work (here, the number of transactions in the period). Several `accepts` on one route (USDC and HBAR) work, and the buyer picks one.
- **The facilitator pays the fee.** The settlement transaction's ID belongs to the facilitator's fee payer, so an x402 sale is recognisable on the mirror node from the payer alone. Kashf's whole sale-versus-transfer rule rests on this.
- **The mirror node is a free account graph.** The creator of an account is the payer of its creation transaction. That also holds for lazily created accounts, where the child `CRYPTOCREATEACCOUNT` record shares the transfer's `transaction_id`. `account.publickey` accepts the raw hex key for both ECDSA and ED25519. No EVM chain gives a funding-source check this cheaply.
- **HCS is cheap and simple.** Measured on mainnet: topic creation with an admin key and an auto-renew account 0.6247 HBAR, a message 0.005–0.008 HBAR. Messages are readable back from the mirror node within seconds, which lets the page rebuild a statement right after it is published.

## What hurt (specifics)

1. **Mirror-node 60-day windows.** For `account.id=` queries the mirror node scans one 60-day window per page. It returns **empty pages that still carry `links.next`**, even with no timestamp filter: "the latest 100 transactions" came back as the 37 rows of the newest window. A scan with a page cap and no lower bound silently covers only cap × 60 days. Counting an old wallet's account creations costs one request per 60 days of its age: in one 100-transaction pass, 88 of 157 requests were empty pages. Cold pages took 5–16 s each. That made our first mainnet paid statement take 70 s and fail at the host's 60 s limit (nothing was charged), until we added read-ahead of the predicted windows. Ask: document the windowing on the REST API page, and either skip empty windows server-side or return the next non-empty timestamp.
2. **`sequencenumber=gt:0` is HTTP 400** on `/api/v1/topics/{id}/messages` ("Invalid parameter: sequencenumber"). The natural "read from the start" filter fails; you have to omit it on the first read. Ask: accept `gt:0`.
3. **No way to ask "who has created more than N accounts".** We need it for hub detection: a wallet provider's account creator must not link two strangers. Our only option is to page a creator's `CRYPTOCREATEACCOUNT` history, which runs straight into point 1. Ask: a creation count per account (or `?transactiontype=CRYPTOCREATEACCOUNT` that is not windowed).
4. **Self-transfers show as fee movement only,** and value moved with system accounts (staking rewards) looks like a transfer. Both need special cases in any books built from the mirror node. A short note in the docs would save the next team the investigation.
5. **Hollow accounts.** A transfer to a bare EVM address creates an account with no key until its first own transaction. Shared-key checks and ENSIP-28 consent are impossible until then.
6. **x402 details we had to find in the source:**
   - HBAR is not a default asset: the buyer opts in with `setSpendControls({ allowedAssets: [{ network, asset: "0.0.0", maxAmountPerPayment }] })`, and the default cap is $1 per payment.
   - The settle response carries no amount (read it from the accepted requirements).
   - The payer is in three places (the signed transfer in `PAYMENT-SIGNATURE`, `onAfterVerify`, `onAfterSettle`).
   - The Express middleware runs the handler after verify and before settle, and buffers the reply. Side effects such as an HCS message belong in `onAfterSettle`.

   All four deserve a line in the Hedera x402 guide.
7. **The buyer's signed transfer expires in about 120 s** (SDK default validity). Any work the seller does between verify and settle has to finish well inside that window, on a cold mirror node too. This pushed us to bound every scan and read ahead (point 1).
8. **Version drift between facilitators.** 2.19.0 failed against Blocky402 before the event; h402 runs 2.33.0 while we stay on 2.32.0. It interoperated, but there is no published compatibility matrix, so every new facilitator is a live test.
9. **No list of facilitator fee payers.** Telling a sale from a transfer needs every facilitator's fee-payer account, and a facilitator can be added at any time. We keep a dated list (`0.0.x@<since>`) so old statements still rebuild to the same hash. Ask: a published registry of Hedera x402 facilitators and their fee-payer accounts, with start dates.
10. **Unsolicited dust.** A 1-tinybar transfer arrived minutes after our mainnet account was created. Books need an "other receipts, not revenue" column from day one.
11. **Testnet exchange rate.** The testnet rate priced HBAR at about $0.044, so HBAR-priced test payments needed caps of several HBAR. Worth a note for teams that test HBAR pricing on testnet.

## Issues to file

Points 1, 2, 3 and 9 are suggestions for the mirror node and the x402 docs. Links to the GitHub issues will be added here once they are filed.
