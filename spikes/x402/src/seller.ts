// T1.2 seller: one paid route on Hedera testnet through Blocky402, with two `accepts` entries
// (testnet USDC and HBAR, ADR-016). Answers, by logging what actually happens:
//   Q1 can the price function read the request?  (USDC price comes from the JSON body)
//   Q4 where is the payer exposed?  (payment header in the handler, verify hook, settle hook)
// The handler runs after verify and before settle: the middleware buffers the reply and only
// sends it once the facilitator has settled.
import { HTTPFacilitatorClient, x402ResourceServer } from "@x402/core/server";
import { decodePaymentSignatureHeader } from "@x402/core/http";
import type { HTTPRequestContext } from "@x402/core/server";
import { paymentMiddleware } from "@x402/express";
import { HBAR_ASSET_ID, getNetForAccount, inspectHederaTransaction } from "@x402/hedera";
import { ExactHederaScheme } from "@x402/hedera/exact/server";
import express from "express";
import { hashscan, spikeEnv } from "./env.ts";

const env = spikeEnv();
const NETWORK = "hedera:testnet";
const ROUTE = "POST /spike/statement";

type SpikeBody = { txCount?: number };

/** Metered USD price: $0.01 base plus $0.01 per 100 transactions, read from the request body. */
function usdPrice(ctx: HTTPRequestContext): number {
  const body = ctx.adapter.getBody?.() as SpikeBody | undefined;
  const txCount = Math.max(0, Math.floor(Number(body?.txCount ?? 0)));
  const usd = 0.01 + Math.floor(txCount / 100) * 0.01;
  console.log(
    `[price] body=${JSON.stringify(body)} query=${JSON.stringify(ctx.adapter.getQueryParams?.())} → $${usd.toFixed(2)}`,
  );
  return usd;
}

/** HBAR price = USD price ÷ the network rate on the mirror node (ADR-016), in tinybars. */
async function tinybarsFor(usd: number): Promise<string> {
  const res = await fetch(`${env.mirrorUrl}/api/v1/network/exchangerate`);
  const rate = (await res.json()) as {
    current_rate: { cent_equivalent: number; hbar_equivalent: number };
  };
  const usdPerHbar = rate.current_rate.cent_equivalent / rate.current_rate.hbar_equivalent / 100;
  const tinybars = Math.ceil((usd / usdPerHbar) * 1e8);
  console.log(`[price] HBAR at $${usdPerHbar.toFixed(5)} → ${tinybars} tinybars`);
  return String(tinybars);
}

const server = new x402ResourceServer(new HTTPFacilitatorClient({ url: env.facilitatorUrl }))
  .register(NETWORK, new ExactHederaScheme())
  .onAfterVerify(({ result, requirements }) => {
    console.log(
      `[verify] valid=${result.isValid} payer=${result.payer} asset=${requirements.asset} amount=${requirements.amount}`,
    );
    return Promise.resolve();
  })
  .onAfterSettle(({ result }) => {
    console.log(
      `[settle] success=${result.success} payer=${result.payer} tx=${result.transaction} amount=${result.amount} network=${result.network}`,
    );
    if (result.transaction) console.log(`[settle] ${hashscan("transaction", result.transaction)}`);
    return Promise.resolve();
  });

const app = express();
app.use(express.json());
app.use(
  paymentMiddleware(
    {
      [ROUTE]: {
        description: "Kashf T1.2 spike: a paid testnet route",
        mimeType: "application/json",
        accepts: [
          {
            scheme: "exact",
            network: NETWORK,
            payTo: env.sellerId,
            price: (ctx) => ({
              asset: env.usdcTokenId,
              amount: String(Math.round(usdPrice(ctx) * 1e6)),
            }),
          },
          {
            scheme: "exact",
            network: NETWORK,
            payTo: env.sellerId,
            price: async (ctx) => ({
              asset: HBAR_ASSET_ID,
              amount: await tinybarsFor(usdPrice(ctx)),
            }),
          },
        ],
      },
    },
    server,
  ),
);

app.post("/spike/statement", (req, res) => {
  // Q4, before settlement: the signed transfer in the payment header names the payer.
  const header = req.header("PAYMENT-SIGNATURE");
  let payer = "unknown";
  if (header) {
    const payload = decodePaymentSignatureHeader(header);
    const tx = inspectHederaTransaction(String(payload.payload["transaction"]));
    const debited = [...tx.hbarTransfers, ...Object.values(tx.tokenTransfers).flat()].filter(
      (t) => BigInt(t.amount) < 0n,
    );
    payer = debited.map((t) => t.accountId).join(",");
    const accepted = payload.accepted;
    console.log(
      `[handler] txId=${tx.transactionId} txIdAccount=${tx.transactionIdAccountId} debited=${payer}`,
    );
    console.log(
      `[handler] accepted asset=${accepted.asset} amount=${accepted.amount} sellerNet=${getNetForAccount([...tx.hbarTransfers, ...Object.values(tx.tokenTransfers).flat()], env.sellerId)}`,
    );
  }
  res.json({ ok: true, subject: payer, note: "spike: the statement would be built here" });
});

app.listen(env.port, () => {
  console.log(
    `seller on http://localhost:${env.port} · payTo ${hashscan("account", env.sellerId)}`,
  );
});
