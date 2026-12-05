// Live check of the note: buys one inference from the supplier through the same buyer, envelope,
// ADR-003 check and guard as the API, for a saved statement reply (logs/, git-ignored) or for Kashf's
// own books built live from the mirror (`own`, from KASHF's creation to now).
//   node --env-file=../../.env scripts/live-note.ts <testnet|mainnet> <reply.json | own> [--model <id>]
// Mainnet signs a real payment from KASHF: it runs only with --mainnet-approved, passed after
// Farouk's yes in the session (ADR-007), and only to the mainnet SUPPLIER_ALLOWLIST.
import { readFileSync } from "node:fs";
import { buildStatement } from "@kashf/books";
import { isoToConsensus, StatementResponse, type Network, type Statement } from "@kashf/core";
import { loadConfig } from "@kashf/core/config";
import { accountInfo, gatherStatementInput, HubCache, MirrorClient } from "@kashf/mirror";
import { templateNote } from "../../../apps/api/src/note.ts";
import { CustomerLedger, SpendReader, writeNote, x402NoteBuyer } from "../src/index.ts";

const [network, source] = process.argv.slice(2) as [Network, string | undefined];
if ((network !== "testnet" && network !== "mainnet") || !source) {
  throw new Error("usage: live-note.ts <testnet|mainnet> <reply.json | own> [--model <id>]");
}
if (network === "mainnet" && !process.argv.includes("--mainnet-approved")) {
  throw new Error("mainnet signs a real payment: pass --mainnet-approved after Farouk's yes");
}
const cfg = loadConfig({ ...process.env, KASHF_NETWORK: network }, { signer: true, service: true });
if (!cfg.signer || !cfg.service) throw new Error("no signer or service settings");
const i = process.argv.indexOf("--model");
const supplier = cfg.service.supplier;
const model = i > 0 ? process.argv[i + 1] : supplier?.model;
if (!supplier || !model) throw new Error("SUPPLIER_URL and SUPPLIER_MODEL are empty");
const allowlist = cfg.service.envelope.supplierAllowlist;
const client = new MirrorClient({ baseUrl: cfg.mirrorUrl, maxRps: cfg.mirror.maxRps });
const kashf = cfg.signer.accountId;

async function ownBooks(): Promise<Statement> {
  const created = (await accountInfo(client, kashf))?.created_timestamp;
  const to = isoToConsensus(new Date().toISOString());
  const { input } = await gatherStatementInput({
    client,
    hubCache: new HubCache(),
    subject: kashf,
    network,
    period: { from: created ?? to, to },
    asOf: to,
    params: { ...cfg.books, facilitatorFeePayers: cfg.facilitatorFeePayers },
    requestBudget: cfg.mirror.requestBudget,
  });
  return buildStatement(input);
}

const statement =
  source === "own"
    ? await ownBooks()
    : StatementResponse.parse(JSON.parse(readFileSync(source, "utf8"))).statement;
const buyer = x402NoteBuyer({
  url: supplier.url,
  model,
  envelope: {
    network: `hedera:${network}`,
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
const r = await writeNote(statement, {
  usdcTokenId: cfg.usdcTokenId,
  template: templateNote(statement, cfg.usdcTokenId),
  buyer,
});
console.log(
  `[note] ${network} ${model}: ${r.source} in ${Date.now() - started} ms${r.reason ? ` (${r.reason})` : ""}`,
);
console.log(`[note] ${r.note}`);
if (r.purchase) {
  const link = r.purchase.tx
    ? `https://hashscan.io/${network}/transaction/${r.purchase.tx} (${network})`
    : "no settlement id";
  console.log(
    `[note] paid ${r.purchase.amount} (USDC smallest units) to ${r.purchase.payTo}: ${link}`,
  );
}
