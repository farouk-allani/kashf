// Live testnet check of POST /v1/statement, paid in testnet USDC by Farouk's own testnet account
// (TESTNET_OPERATOR_ID): a labelled test payment, never revenue. Testnet only.
//   pnpm --filter api pay:testnet                 # statement for the paying account
//   pnpm --filter api pay:testnet -- --other      # ask for another account: 403, nothing charged
//   pnpm --filter api pay:testnet -- --api <url>  # pay a hosted testnet API instead of localhost
// Prints status, hash, links and totals; the full reply goes to logs/ (git-ignored), since a
// statement lists counterparties.
import { mkdirSync, writeFileSync } from "node:fs";
import { PrivateKey } from "@hiero-ledger/sdk";
import { x402Client } from "@x402/core/client";
import { decodePaymentResponseHeader, wrapFetchWithPayment } from "@x402/fetch";
import { createClientHederaSigner } from "@x402/hedera";
import { ExactHederaScheme } from "@x402/hedera/exact/client";
import { StatementResponse } from "@kashf/core";
import { loadConfigOrExit } from "@kashf/core/config";

const cfg = loadConfigOrExit({ signer: true, service: true });
if (cfg.network !== "testnet" || !cfg.signer || !cfg.service) {
  throw new Error("pay-testnet runs on testnet only (KASHF_NETWORK=testnet)");
}
const need = (name: string) => {
  const v = process.env[name]?.trim();
  if (!v) throw new Error(`${name} is empty`);
  return v;
};
const payer = need("TESTNET_OPERATOR_ID");
const other = process.argv.includes("--other");
const account = other ? cfg.signer.accountId : payer;
const opt = (name: string) => {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const api = (opt("--api") ?? `http://localhost:${cfg.service.api.port}`).replace(/\/+$/, "");
const from = opt("--from") ?? "2026-12-04T00:00:00Z";
const to = opt("--to") ?? new Date().toISOString();

const signer = createClientHederaSigner(
  payer,
  PrivateKey.fromStringECDSA(need("TESTNET_OPERATOR_KEY")),
  {
    network: "hedera:testnet",
  },
);
const client = new x402Client()
  .register("hedera:testnet", new ExactHederaScheme(signer))
  .onBeforePaymentCreation(({ selectedRequirements: r }) => {
    console.log(
      `[pay] ${r.amount} of ${r.asset} to ${r.payTo} on ${r.network} (labelled test payment)`,
    );
    return Promise.resolve();
  });
const pay = wrapFetchWithPayment(fetch, client);
const started = Date.now();
console.log(`[pay] POST ${api}/v1/statement (testnet)`);
const res = await pay(`${api}/v1/statement`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ account, from, to, network: "testnet" }),
});
const text = await res.text();
console.log(`[pay] HTTP ${res.status} in ${Date.now() - started} ms`);
const settled = res.headers.get("PAYMENT-RESPONSE");
if (settled) console.log(`[pay] settled: ${JSON.stringify(decodePaymentResponseHeader(settled))}`);
// A paid retry (ADR-028): the earlier statement comes back and this payment is never settled.
const already = res.headers.get("Kashf-Already-Paid");
if (already) console.log(`[pay] already paid by ${already}: this payment was not settled`);
if (res.status !== 200) {
  console.log(`[pay] ${text}`);
} else {
  const body = StatementResponse.parse(JSON.parse(text));
  mkdirSync("../../logs", { recursive: true });
  const out = `../../logs/t2.5-statement-${Date.now()}.json`;
  writeFileSync(out, JSON.stringify(body, null, 1));
  const s = body.statement;
  console.log(
    `[pay] hash ${body.hash} · lines ${s.lines.length} · customers ${s.customers.length}`,
  );
  for (const [asset, t] of Object.entries(s.totals))
    console.log(`[pay]   ${asset} ${JSON.stringify(t)}`);
  console.log(`[pay] partial: ${s.partial ? s.partial.reason : "no"}`);
  console.log(`[pay] settlement ${body.links.settlement} (testnet)`);
  console.log(`[pay] ATTEST ${body.links.attest ?? "not published"} (testnet)`);
  console.log(`[pay] full reply → ${out}`);
}
