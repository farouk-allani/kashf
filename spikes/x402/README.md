# Spike T1.2: x402 on Hedera testnet through Blocky402

A paid route (`@x402/express`) and a buyer (`@x402/fetch` + `@x402/hedera`), all `@x402/*` at **2.32.0**, with `@hiero-ledger/sdk` 2.90.1 (the one the x402 packages pin). Testnet only. IDs, keys and URLs come from the repo's `.env`.

```
pnpm --filter @kashf/spike-x402 supported      # read-only: what each facilitator lists
pnpm --filter @kashf/spike-x402 seller         # paid route on http://localhost:4602
pnpm --filter @kashf/spike-x402 buyer -- hbar  # or: usdc
```

## What it showed (Dec 4, 2026)

| Question                                         | Answer                                                                                                                                                                                                                    |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Does 2.32.0 work against Blocky402?              | Yes. HBAR payment settled in about 3 s: [HashScan](https://hashscan.io/testnet/transaction/0.0.7162784@1796373165.251143337). 2.16.0 was not needed.                                                                      |
| Can the price function read the request?         | Yes. A `DynamicPrice` gets the request adapter (`getBody()`, `getQueryParams()`); with `express.json()` before the middleware, a body of `{"txCount":250}` priced at $0.03. Metered prices work.                          |
| Does an HBAR opt-in settle?                      | Yes. The seller lists HBAR as asset `0.0.0` (amount in tinybars, from the mirror node's exchange rate); the buyer opts in with `setSpendControls({ allowedAssets: [{ network, asset: "0.0.0", maxAmountPerPayment }] })`. |
| Several `accepts` on one route?                  | Yes. One route offers testnet USDC and HBAR; the buyer picks one with a payment policy.                                                                                                                                   |
| Does mainnet `/supported` list `hedera:mainnet`? | Yes: `exact` on `hedera:mainnet` (read-only GET, no transaction).                                                                                                                                                         |
| Where is the payer?                              | Three places: in the handler, from the signed transfer in `PAYMENT-SIGNATURE` (the debited account); `onAfterVerify` → `result.payer`; `onAfterSettle` → `result.payer` and `result.transaction`.                         |

Notes:

- The middleware runs the handler **after verify and before settle**, buffers the reply, and sends it only once settlement succeeds. A reply is never released unpaid, but anything published as a side effect (an HCS message, for example) belongs in `onAfterSettle`, not in the handler.
- The settlement transaction's ID belongs to the facilitator's fee payer, which pays the network fee; the buyer's account is only debited the price. That is how a sale can be recognised on the mirror node.
- A buyer without the token balance is refused at the facilitator's preflight (`invalid_exact_hedera_payload_preflight_failed`, verify `isValid: false`); nothing is submitted.
- The settle response carries no `amount`; read it from the accepted requirements.
