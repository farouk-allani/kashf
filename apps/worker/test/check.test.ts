import { describe, expect, it } from "vitest";
import { utcDayBounds, type Daily } from "@kashf/core";
import { buildStatement, statementHash } from "@kashf/books";
import { HubCache, gatherStatementInput } from "@kashf/mirror";
import { Mirror, ts } from "../../api/test/stubs.ts";
import { checkLedger, sumDailies } from "../src/check.ts";
import { LedgerState } from "../src/ledger.ts";
import { runPass } from "../src/run.ts";
import { TopicCap } from "@kashf/hcs";

const KASHF = "0.0.5100";
const OWNER = "0.0.5000";
const DUST = "0.0.6002";
const USDC = "0.0.8001";
const LEDGER = "0.0.5300";
const DEC3 = 1796256000;
const DEC4 = DEC3 + 86_400;
const PARAMS = { hops: 3, hubMin: 25, fundingWindowDays: 7, facilitatorFeePayers: [] };

const daily = (day: string, hbar: Partial<Daily["totals"][string]>): Daily => ({
  v: 1,
  t: "DAILY",
  day,
  totals: { HBAR: { ext: "0", rel: "0", own: "0", oth: "0", cost: "0", net: "0", ...hbar } },
  customers: 0,
  hash: "d".repeat(64),
});

describe("sumDailies", () => {
  it("adds every field per asset, signed amounts included", () => {
    expect(
      sumDailies([
        daily("2026-12-03", { own: "10", cost: "3", net: "-3" }),
        daily("2026-12-04", { own: "-4", cost: "2", net: "-2" }),
      ]),
    ).toEqual({ HBAR: { ext: "0", rel: "0", own: "6", oth: "0", cost: "5", net: "-5" } });
  });
});

describe("checkLedger", () => {
  /** Kashf on a mirror stand-in, booked by the worker over two closed days. */
  async function booked() {
    const mirror = new Mirror();
    mirror.world
      .account(OWNER, { creator: null, at: DEC3 - 86_400 })
      .account(KASHF, { creator: OWNER, at: DEC3 + 3_600 })
      .account(DUST, { creator: null, at: DEC3 - 86_400 })
      .tx({
        payer: OWNER,
        at: DEC3 + 3_700,
        hbar: [
          [OWNER, -500],
          [KASHF, 500],
        ],
      })
      .tx({
        payer: KASHF,
        at: DEC4 + 100,
        hbar: [
          [KASHF, -200],
          [OWNER, 200],
        ],
      })
      .tx({
        payer: DUST,
        at: DEC4 + 600,
        hbar: [
          [DUST, -1],
          [KASHF, 1],
        ],
      });
    const topic: { seq: number; ts: string; payer: string; text: string }[] = [];
    mirror.topics.set(LEDGER, topic);
    let at = DEC4 + 86_400 + 3_600;
    const submit = (_topic: string, text: string) => {
      at++;
      mirror.world.tx({ payer: KASHF, at });
      topic.push({ seq: topic.length + 1, ts: ts(at), payer: KASHF, text });
      return Promise.resolve(`${KASHF}@${at}.000000000`);
    };
    await runPass({
      client: mirror.client(),
      hubCache: new HubCache(),
      network: "testnet",
      kashfAccount: KASHF,
      ledgerTopic: LEDGER,
      usdcTokenId: USDC,
      params: PARAMS,
      requestBudget: 400,
      ledger: new LedgerState(KASHF),
      cap: new TopicCap({ max: 500, now: () => at * 1000, count: () => Promise.resolve(0) }),
      submit,
      nowMs: at * 1000,
      log: () => {},
    });
    const check = () =>
      checkLedger({
        client: mirror.client(),
        hubCache: new HubCache(),
        network: "testnet",
        kashfAccount: KASHF,
        ledgerTopic: LEDGER,
        usdcTokenId: USDC,
        params: PARAMS,
        requestBudget: 400,
      });
    /** The day's hash under kashf-1, as a DAILY posted before kashf-2 carries it. */
    const kashf1Hash = async (day: string) => {
      const period = utcDayBounds(day);
      const { input } = await gatherStatementInput({
        client: mirror.client(),
        hubCache: new HubCache(),
        subject: KASHF,
        network: "testnet",
        period,
        asOf: period.to,
        params: PARAMS,
        requestBudget: 400,
      });
      return statementHash(buildStatement({ ...input, method: "kashf-1" }));
    };
    return { topic, check, kashf1Hash };
  }

  it("rebuilds every DAILY to the same hash and totals, and their sum to one statement", async () => {
    const { check } = await booked();
    const r = await check();
    expect(r.days.map((d) => [d.day, d.hashEqual, d.totalsEqual])).toEqual([
      ["2026-12-03", true, true],
      ["2026-12-04", true, true],
    ]);
    expect(r.entries).toBe(r.distinctEntries);
    expect(r.entries).toBeGreaterThan(0);
    expect(r.sumEqual).toBe(true);
    expect(r.summed.HBAR?.own).toBe("300");
  });

  it("writes the method on new DAILYs and rebuilds one with no method as kashf-1 (ADR-027)", async () => {
    const { topic, check, kashf1Hash } = await booked();
    const last = topic.at(-1);
    if (!last) throw new Error("no message");
    const d = JSON.parse(last.text) as Daily;
    expect(d.method).toBe("kashf-2");
    const { method: _, ...old } = d;
    last.text = JSON.stringify({ ...old, hash: await kashf1Hash(d.day) });
    const r = await check();
    expect(r.days.find((x) => x.day === d.day)).toMatchObject({
      hashEqual: true,
      totalsEqual: true,
    });
    last.text = JSON.stringify(old);
    expect((await check()).days.find((x) => x.day === d.day)?.hashEqual).toBe(false);
  });

  it("notices a DAILY whose totals or hash do not match the books", async () => {
    const { topic, check } = await booked();
    const last = topic.at(-1);
    if (!last) throw new Error("no message");
    const d = JSON.parse(last.text) as Daily;
    expect(d.t).toBe("DAILY");
    last.text = JSON.stringify({ ...d, totals: { HBAR: { ...d.totals.HBAR, oth: "999" } } });
    const r = await check();
    expect(r.days.find((x) => x.day === d.day)).toMatchObject({
      hashEqual: true,
      totalsEqual: false,
    });
    expect(r.sumEqual).toBe(false);
  });

  it("notices an ENTRY posted twice", async () => {
    const { topic, check } = await booked();
    const entry = topic.find((m) => m.text.includes('"ENTRY"'));
    if (!entry) throw new Error("no entry");
    topic.push({ ...entry, seq: topic.length + 1, ts: ts(DEC4 + 90_000) });
    const r = await check();
    expect(r.entries).toBe(r.distinctEntries + 1);
  });
});
