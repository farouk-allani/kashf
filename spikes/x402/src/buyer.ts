// T1.2 buyer: pays the spike seller on Hedera testnet through Blocky402.
//   node --env-file=../../.env src/buyer.ts hbar   (Q2: does an HBAR opt-in settle?)
//   node --env-file=../../.env src/buyer.ts usdc   (the default asset)
// The key is read from .env and never printed.
import { x402Client } from "@x402/core/client";
import { decodePaymentResponseHeader, wrapFetchWithPayment } from "@x402/fetch";
import { HBAR_ASSET_ID, PrivateKey, createClientHederaSigner } from "@x402/hedera";
import { ExactHederaScheme } from "@x402/hedera/exact/client";
import { hashscan, spikeEnv } from "./env.ts";

const env = spikeEnv();
const NETWORK = "hedera:testnet";
const choice = process.argv[2] === "hbar" ? "hbar" : "usdc";
const wanted = choice === "hbar" ? HBAR_ASSET_ID : env.usdcTokenId;

const signer = createClientHederaSigner(env.buyerId, PrivateKey.fromStringECDSA(env.buyerKey), {
  network: NETWORK,
});

const client = new x402Client()
  .register(NETWORK, new ExactHederaScheme(signer))
  // HBAR is not a default asset: opt in, capped at 1 HBAR per payment. USDC keeps the $1 default cap.
  .setSpendControls({
    allowedAssets: [{ network: NETWORK, asset: HBAR_ASSET_ID, maxAmountPerPayment: "100000000" }],
  })
  // Pick the `accepts` entry for the asset asked on the command line.
  .registerPolicy((_version, reqs) => reqs.filter((r) => r.asset === wanted))
  .onBeforePaymentCreation(({ selectedRequirements: r }) => {
    console.log(`[buyer] paying ${r.amount} of ${r.asset} to ${r.payTo} on ${r.network}`);
    return Promise.resolve();
  });

const pay = wrapFetchWithPayment(fetch, client);
const started = Date.now();
const res = await pay(`http://localhost:${env.port}/spike/statement`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ txCount: 250 }),
});
console.log(`[buyer] HTTP ${res.status} in ${Date.now() - started} ms · body ${await res.text()}`);

const header = res.headers.get("PAYMENT-RESPONSE");
if (header) {
  const settled = decodePaymentResponseHeader(header);
  console.log(`[buyer] settle response ${JSON.stringify(settled)}`);
  if (settled.transaction) console.log(`[buyer] ${hashscan("transaction", settled.transaction)}`);
} else {
  console.log("[buyer] no PAYMENT-RESPONSE header");
}
