// Farouk's labelled mainnet test payment (T2.10, ADR-007): one statement of his own mainnet wallet
// (FAROUK_MAINNET_WALLET_ID, the account that created KASHF), paid from that wallet. Kashf's engine
// books it in the owner or related column, never as revenue, and the page shows it so.
// It sends a real mainnet payment: run it only after Farouk's explicit yes in the session.
//   pnpm --filter api pay:mainnet -- --api <url> --dry-run              # checks only, pays nothing
//   pnpm --filter api pay:mainnet -- --api <url> [--asset usdc|hbar] [--from <iso>] [--to <iso>] --approved
// Needs FAROUK_MAINNET_TEST_KEY (that wallet's private key) in .env for this one run; remove it
// after. The key type is read from the mirror, and the key must match the wallet's key before
// anything is signed. It pays only KASHF_MAINNET_ID, only the quoted amount, never above
// PRICE_CAP_USDC. Prints IDs, amounts and links only, never a key.
import { mkdirSync, writeFileSync } from "node:fs";
import { PrivateKey } from "@hiero-ledger/sdk";
import { x402Client } from "@x402/core/client";
import { decodePaymentResponseHeader, wrapFetchWithPayment } from "@x402/fetch";
import { HBAR_ASSET_ID, createClientHederaSigner } from "@x402/hedera";
import { ExactHederaScheme } from "@x402/hedera/exact/client";
import { QuoteResponse, StatementResponse } from "@kashf/core";

const stop = (why: string): never => {
  process.stderr.write(`[pay] ${why}\n`);
  process.exit(1);
};
const opt = (name: string) => {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const need = (name: string) => process.env[name]?.trim() || stop(`${name} is empty in .env`);

const dryRun = process.argv.includes("--dry-run");
if (!dryRun && !process.argv.includes("--approved")) {
  stop(
    "this sends a real mainnet payment from Farouk's wallet. Run it only after his explicit yes, " +
      "with --approved (or check everything first with --dry-run).",
  );
}
const api = (opt("--api") ?? stop("--api <url> is required")).replace(/\/+$/, "");
const asset = opt("--asset") ?? "usdc";
if (asset !== "usdc" && asset !== "hbar") stop("--asset must be usdc or hbar");
const from = opt("--from") ?? "2026-12-03T00:00:00Z";
const to = opt("--to") ?? new Date(Date.now() - 60_000).toISOString().slice(0, 19) + "Z";
const wallet = need("FAROUK_MAINNET_WALLET_ID");
const kashf = need("KASHF_MAINNET_ID");
const mirror = need("MAINNET_MIRROR_URL").replace(/\/+$/, "");
const usdc = need("MAINNET_USDC_TOKEN_ID");
const capUsd = Number(need("PRICE_CAP_USDC"));
const getJson = async (url: string): Promise<unknown> => {
  const r = await fetch(url);
  if (!r.ok) stop(`GET ${url} answered ${r.status}`);
  return r.json();
};

// 1. The API serves mainnet.
const health = (await getJson(`${api}/healthz`)) as { network?: string };
if (health.network !== "mainnet") stop(`${api} serves ${health.network ?? "?"}, not mainnet`);

// 2. The key belongs to the wallet (type from the mirror), checked before anything is signed.
const info = (await getJson(`${mirror}/api/v1/accounts/${wallet}?transactions=false`)) as {
  key?: { _type?: string; key?: string };
};
const raw = need("FAROUK_MAINNET_TEST_KEY");
const key =
  info.key?._type === "ECDSA_SECP256K1"
    ? PrivateKey.fromStringECDSA(raw)
    : info.key?._type === "ED25519"
      ? PrivateKey.fromStringED25519(raw)
      : stop(`the wallet's key type ${info.key?._type ?? "?"} is not a single key`);
const onMirror = (info.key?.key ?? "").toLowerCase();
const pub = key.publicKey;
if (!onMirror || (pub.toStringRaw() !== onMirror && !pub.toStringDer().endsWith(onMirror))) {
  stop("FAROUK_MAINNET_TEST_KEY does not belong to FAROUK_MAINNET_WALLET_ID: nothing signed");
}

// 3. The quote, within the price cap.
const query = new URLSearchParams({ account: wallet, from, to, network: "mainnet" });
const q = QuoteResponse.parse(await getJson(`${api}/v1/quote?${query.toString()}`));
if (Number(q.usd) > capUsd) stop(`the quote is $${q.usd}, above PRICE_CAP_USDC`);
const option = q.pay.find((p) => p.asset === (asset === "hbar" ? "HBAR" : usdc));
if (!option) stop(`the quote offers no ${asset}`);
const amount = option?.amount ?? "0";
const wanted = asset === "hbar" ? HBAR_ASSET_ID : usdc;
console.log(
  `[pay] ${wallet} pays $${q.usd} (${amount} smallest units of ${asset}) to ${kashf} for its ` +
    `statement ${from} → ${to}: a labelled test payment from Kashf's owner (mainnet)`,
);
if (dryRun) {
  console.log("[pay] dry run: health, key and quote checked; nothing signed, nothing paid");
  process.exit(0);
}

// 4. Pay: only KASHF, only the quoted asset and amount.
const signer = createClientHederaSigner(wallet, key, { network: "hedera:mainnet" });
const client = new x402Client()
  .register("hedera:mainnet", new ExactHederaScheme(signer))
  .setSpendControls({
    allowedAssets: [
      { network: "hedera:mainnet", asset: HBAR_ASSET_ID, maxAmountPerPayment: amount },
    ],
  })
  .registerPolicy((_version, reqs) =>
    reqs.filter(
      (r) => r.asset === wanted && r.payTo === kashf && BigInt(r.amount) <= BigInt(amount),
    ),
  )
  .onBeforePaymentCreation(({ selectedRequirements: r }) => {
    if (r.payTo !== kashf || BigInt(r.amount) > BigInt(amount)) {
      return Promise.resolve({ abort: true as const, reason: "not KASHF or above the quote" });
    }
    console.log(`[pay] signing ${r.amount} of ${r.asset} to ${r.payTo} on ${r.network}`);
    return Promise.resolve();
  });
const pay = wrapFetchWithPayment(fetch, client);
const started = Date.now();
const res = await pay(`${api}/v1/statement`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ account: wallet, from, to, network: "mainnet" }),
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
  process.exit(1);
}
const body = StatementResponse.parse(JSON.parse(text));
mkdirSync("../../logs", { recursive: true });
const out = `../../logs/t2.10-mainnet-statement-${Date.now()}.json`;
writeFileSync(out, JSON.stringify(body, null, 1));
console.log(`[pay] hash ${body.hash} · lines ${body.statement.lines.length}`);
console.log(`[pay] settlement ${body.links.settlement} (mainnet)`);
console.log(`[pay] ATTEST ${body.links.attest ?? "not published"} (mainnet)`);
console.log(`[pay] page ${body.links.page}`);
console.log(`[pay] full reply → ${out}`);
