// Live check of the note on testnet: buys one inference from the supplier for a saved statement
// reply (logs/, git-ignored), through the same buyer, envelope, ADR-003 check and guard as the API.
//   node --env-file=../../.env scripts/live-note.ts <statement-reply.json> [--model <id>]
// Testnet only (KASHF_TESTNET_ID pays, testnet USDC). Prints the note, its source and the purchase.
// The fallback shown on a miss is the saved reply's own note, not a fresh template.
import { readFileSync } from "node:fs";
import { StatementResponse } from "@kashf/core";
import { loadConfigOrExit } from "@kashf/core/config";
import { accountInfo, MirrorClient } from "@kashf/mirror";
import { CustomerLedger, SpendReader, writeNote, x402NoteBuyer } from "../src/index.ts";

const cfg = loadConfigOrExit({ signer: true, service: true });
if (cfg.network !== "testnet" || !cfg.signer || !cfg.service) {
  throw new Error("live-note runs on testnet only (KASHF_NETWORK=testnet)");
}
const file = process.argv[2];
if (!file) throw new Error("usage: live-note.ts <statement-reply.json> [--model <id>]");
const i = process.argv.indexOf("--model");
const model = i > 0 ? process.argv[i + 1] : cfg.service.supplier?.model;
const supplier = cfg.service.supplier;
if (!supplier || !model) throw new Error("SUPPLIER_URL and SUPPLIER_MODEL are empty");
const allowlist = cfg.service.envelope.supplierAllowlist;
const { statement, note: template } = StatementResponse.parse(
  JSON.parse(readFileSync(file, "utf8")),
);
const client = new MirrorClient({ baseUrl: cfg.mirrorUrl, maxRps: cfg.mirror.maxRps });
const kashf = cfg.signer.accountId;
const buyer = x402NoteBuyer({
  url: supplier.url,
  model,
  envelope: {
    network: "hedera:testnet",
    usdcTokenId: cfg.usdcTokenId,
    allowlist,
    maxPrice: cfg.service.envelope.maxInputPrice,
    maxPerDay: cfg.service.envelope.maxInputSpendPerDay,
    minBalanceTinybar: cfg.service.envelope.minBalanceTinybar,
    noteMinBalance: cfg.service.policy.noteMinBalance,
  },
  kashf: { accountId: kashf, key: cfg.signer.key },
  spend: new SpendReader({ client, kashf, usdcTokenId: cfg.usdcTokenId, suppliers: allowlist }),
  customers: new CustomerLedger({
    client,
    kashfAccount: kashf,
    createdTimestamp: async () => (await accountInfo(client, kashf))?.created_timestamp ?? "",
  }),
});
const started = Date.now();
const r = await writeNote(statement, { usdcTokenId: cfg.usdcTokenId, template, buyer });
console.log(
  `[note] ${model}: ${r.source} in ${Date.now() - started} ms${r.reason ? ` (${r.reason})` : ""}`,
);
console.log(`[note] ${r.note}`);
if (r.purchase?.tx) {
  console.log(`[note] purchase https://hashscan.io/testnet/transaction/${r.purchase.tx} (testnet)`);
}
