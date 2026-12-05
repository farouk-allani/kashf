// ADR-008 supplier check, read-only: may Kashf buy from this account? Run before adding a supplier
// to the allowlist, and again whenever in doubt.
//   node --env-file=../../.env scripts/supplier-check.ts <mainnet|testnet> <supplier 0.0.x>
// Checks, with Kashf's own rules (LINEAGE_HOPS, HUB_MIN_CREATIONS): (1) no common creator within the
// hops, the walk stopping at a hub as the engine's does; (2) no shared public key; (3) no value
// ever sent from Kashf's perimeter to the supplier; (4) the supplier has never paid Kashf (ADR-003).
// Prints the supplier's and Kashf's creator chains: public accounts the check is about, nothing else.
import { isoToConsensus, type Network } from "@kashf/core";
import { loadConfig } from "@kashf/core/config";
import {
  accountInfo,
  creatorOf,
  HubCache,
  isHubAt,
  keyHolders,
  MirrorClient,
  publicKeyOf,
} from "@kashf/mirror";
import { CustomerLedger, payersIn } from "../src/supplier.ts";
import type { MirrorTx } from "@kashf/books";

const [network, supplier] = process.argv.slice(2) as [Network, string];
if ((network !== "mainnet" && network !== "testnet") || !/^0\.0\.\d+$/.test(supplier ?? "")) {
  throw new Error("usage: supplier-check.ts <mainnet|testnet> <0.0.x>");
}
const cfg = loadConfig({ ...process.env, KASHF_NETWORK: network });
const kashf = process.env[network === "mainnet" ? "KASHF_MAINNET_ID" : "KASHF_TESTNET_ID"]?.trim();
if (!kashf) throw new Error(`KASHF_${network.toUpperCase()}_ID is empty`);
const client = new MirrorClient({ baseUrl: cfg.mirrorUrl, maxRps: cfg.mirror.maxRps });
const hubs = new HubCache();
const asOf = isoToConsensus(new Date().toISOString());

/** The account, then its creators up to `hops`, stopping after a hub (the engine's lineage walk). */
async function chain(id: string): Promise<{ ids: string[]; hubs: string[] }> {
  const ids = [id];
  const hubIds: string[] = [];
  let cur = id;
  for (let h = 0; h < cfg.books.hops; h++) {
    const info = await accountInfo(client, cur);
    const c = info ? await creatorOf(client, info) : null;
    if (!c || /^0\.0\.\d{1,3}$/.test(c)) break;
    const ci = await accountInfo(client, c);
    const hub = await isHubAt(client, {
      id: c,
      createdTimestamp: ci?.created_timestamp ?? null,
      asOf,
      hubMin: cfg.books.hubMin,
      cache: hubs,
      maxPages: 60,
    });
    if (hub) {
      hubIds.push(c);
      break;
    }
    ids.push(c);
    cur = c;
  }
  return { ids, hubs: hubIds };
}

const k = await chain(kashf);
const s = await chain(supplier);
const common = s.ids.filter((a) => k.ids.includes(a));
console.log(
  `[check] Kashf chain: ${k.ids.join(" <- ")}${k.hubs.length ? ` (stops at hub ${k.hubs[0]})` : ""}`,
);
console.log(
  `[check] supplier chain: ${s.ids.join(" <- ")}${s.hubs.length ? ` (stops at hub ${s.hubs[0]})` : ""}`,
);
console.log(
  `[check] 1 lineage within ${cfg.books.hops} hops: ${common.length ? `LINK via ${common.join(", ")}` : "no link found"}`,
);

const sInfo = await accountInfo(client, supplier);
const key = publicKeyOf(sInfo);
const holders = key ? (await keyHolders(client, key)).accounts : [];
const shared = holders.filter((a) => k.ids.includes(a));
console.log(
  `[check] 2 shared key with Kashf's perimeter: ${shared.length ? `YES (${shared.join(", ")})` : "no"}`,
);

// (3) Value from the perimeter into the supplier, over the supplier's whole life.
let funded = 0;
let scanned = 0;
let next: string | null =
  `/api/v1/transactions?account.id=${supplier}&timestamp=gte:${sInfo?.created_timestamp ?? "0.0"}&order=asc&limit=100`;
for (let pages = 0; next && pages < 100; pages++) {
  const page: { transactions?: MirrorTx[]; links?: { next?: string | null } } | null =
    await client.fetchJson(next);
  for (const tx of page?.transactions ?? []) {
    scanned++;
    if (payersIn(tx, supplier).some((p) => k.ids.includes(p))) funded++;
  }
  next = page?.links?.next ?? null;
}
console.log(
  `[check] 3 value from Kashf's perimeter to the supplier: ${funded} of ${scanned} transactions${next ? " (scan capped)" : ""}`,
);

const kInfo = await accountInfo(client, kashf);
const ledger = new CustomerLedger({
  client,
  kashfAccount: kashf,
  createdTimestamp: () => Promise.resolve(kInfo?.created_timestamp ?? "0.000000000"),
});
const paid = await ledger.hasPaidKashf(supplier);
console.log(`[check] 4 supplier has paid Kashf: ${paid ? "YES (refused, ADR-003)" : "no"}`);
const ok = !common.length && !shared.length && !funded && !paid && !next;
console.log(
  `[check] ${ok ? "PASS: may be added to the allowlist (Farouk's yes on mainnet)" : "FAIL: do not buy from this account"}`,
);
process.exitCode = ok ? 0 : 1;
