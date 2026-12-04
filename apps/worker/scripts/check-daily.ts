// `pnpm --filter worker check:daily`: rebuilds every DAILY on kashf-ledger from the mirror node with
// a fresh client (nothing shared with the worker) and compares hash and totals; counts ENTRYs and
// distinct lines; compares the summed DAILYs with one statement over all their days. Read-only:
// nothing is submitted. Prints IDs, amounts and links only. Exit 1 on any mismatch.
import { fromSmallest, hashscanTopic, HBAR, HBAR_DECIMALS, USDC_DECIMALS } from "@kashf/core";
import { loadConfigOrExit } from "@kashf/core/config";
import { HubCache, MirrorClient } from "@kashf/mirror";
import { checkLedger } from "../src/check.ts";

const cfg = loadConfigOrExit({ signer: true });
const signer = cfg.signer;
if (!signer) throw new Error("the config loader returned no signer settings");
const net = cfg.network;
const client = new MirrorClient({ baseUrl: cfg.mirrorUrl, maxRps: cfg.mirror.maxRps });
const name = (asset: string) =>
  asset === HBAR ? "HBAR" : asset === cfg.usdcTokenId ? "USDC" : asset;
const units = (asset: string, v: string) =>
  asset === HBAR
    ? fromSmallest(v, HBAR_DECIMALS)
    : asset === cfg.usdcTokenId
      ? fromSmallest(v, USDC_DECIMALS)
      : v;
const show = (totals: Record<string, Record<string, string>>) =>
  Object.entries(totals)
    .map(
      ([a, t]) =>
        `${name(a)} ${Object.entries(t)
          .map(([k, v]) => `${k} ${units(a, v)}`)
          .join(" ")}`,
    )
    .join(" | ") || "(no amounts)";

console.log(`kashf-ledger ${hashscanTopic(net, signer.ledgerTopic)} (${net})`);
const r = await checkLedger({
  client,
  hubCache: new HubCache(),
  network: net,
  kashfAccount: signer.accountId,
  ledgerTopic: signer.ledgerTopic,
  usdcTokenId: cfg.usdcTokenId,
  params: { ...cfg.books, facilitatorFeePayers: cfg.facilitatorFeePayers },
  requestBudget: cfg.mirror.requestBudget,
});
let ok = true;
for (const d of r.days) {
  const good = d.hashEqual && d.totalsEqual;
  ok &&= good;
  console.log(
    `DAILY ${d.day}: hash ${d.hashEqual ? "equal" : "DIFFERS"} · totals ${d.totalsEqual ? "equal" : "DIFFER"} · ` +
      `${d.daily.customers} customers · ${show(d.daily.totals)} · hash ${d.daily.hash.slice(0, 12)}…`,
  );
}
const dupes = r.entries - r.distinctEntries;
ok &&= dupes === 0;
console.log(
  `ENTRY ${r.entries} messages, ${r.distinctEntries} distinct lines (${dupes} posted twice) · invalid messages ${r.invalid}`,
);
if (r.sumEqual !== null) {
  ok &&= r.sumEqual;
  console.log(
    `sum of ${r.days.length} DAILY ${r.sumEqual ? "equals" : "DIFFERS FROM"} one statement over the same days: ${show(r.whole)}`,
  );
}
console.log(ok ? "ledger check: OK" : "ledger check: MISMATCH");
console.log(`mirror requests ${client.requests}`);
process.exitCode = ok ? 0 : 1;
