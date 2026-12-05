import { describe, expect, it } from "vitest";
import { buildStatement, statementHash } from "@kashf/books";
import { decodeMessage, utcDayBounds, type Daily, type Entry, type HcsMessage } from "@kashf/core";
import { TopicCap, kashfMessagesOn } from "@kashf/hcs";
import { HubCache, gatherStatementInput } from "@kashf/mirror";
import { Mirror, ts, type World } from "../../api/test/stubs.ts";
import { LedgerState } from "../src/ledger.ts";
import { lineKey } from "../src/messages.ts";
import { runPass, type PassOptions } from "../src/run.ts";

// Made-up IDs: KASHF, its owner (creator), a facilitator fee payer, a buyer, a dust sender, USDC.
const KASHF = "0.0.5100";
const OWNER = "0.0.5000";
const FAC = "0.0.7001";
const BUYER = "0.0.6001";
const BUYER_MAKER = "0.0.6900";
const DUST = "0.0.6002";
const USDC = "0.0.8001";
const LEDGER = "0.0.5300";
const ATTEST = "0.0.5200";
const DEC3 = 1796256000; // 2026-12-03T00:00:00Z
const DEC4 = DEC3 + 86_400;
const DEC5 = DEC4 + 86_400;
const PARAMS = { hops: 3, hubMin: 25, fundingWindowDays: 7, facilitatorFeePayers: [FAC] };

/** Kashf's world: created Dec 3 with capital, one sale on Dec 3, dust on Dec 4. */
function setup() {
  const mirror = new Mirror();
  const w: World = mirror.world;
  w.account(OWNER, { creator: null, at: DEC3 - 86_400 })
    .account(KASHF, { creator: OWNER, at: DEC3 + 3_600 })
    .account(BUYER_MAKER, { creator: null, at: DEC3 - 86_400 })
    .account(BUYER, { creator: BUYER_MAKER, at: DEC3 - 3_600 })
    .account(DUST, { creator: null, at: DEC3 - 86_400 })
    .account(FAC, { creator: null, at: DEC3 - 86_400 })
    .tx({
      payer: OWNER,
      at: DEC3 + 3_700,
      hbar: [
        [OWNER, -20_000_000_000],
        [KASHF, 20_000_000_000],
      ],
    })
    .tx({
      payer: FAC,
      at: DEC3 + 7_200,
      tokens: [
        [USDC, BUYER, -100_000],
        [USDC, KASHF, 100_000],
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
  const clock = { ms: (DEC4 + 43_200) * 1000 };
  let failAfter = Infinity;
  let submits = 0;
  // A submit puts the message on the topic and books its fee on KASHF, at one consensus timestamp.
  const submit = (topicId: string, text: string) => {
    if (submits >= failAfter) return Promise.reject(new Error("network down"));
    submits++;
    expect(topicId).toBe(LEDGER);
    clock.ms += 1_000;
    const at = Math.floor(clock.ms / 1000);
    w.tx({ payer: KASHF, at });
    topic.push({ seq: topic.length + 1, ts: ts(at), payer: KASHF, text });
    return Promise.resolve(`${KASHF}@${at - 2}.000000000`);
  };
  const ledger = new LedgerState(KASHF);
  const hubCache = new HubCache();
  // The cap counts KASHF's messages on both topics, read back through the mirror like in production.
  const capOf = (max: number) =>
    new TopicCap({
      max,
      now: () => clock.ms,
      count: kashfMessagesOn(mirror.client(), { topics: [LEDGER, ATTEST], kashfAccount: KASHF }),
    });
  const cap = capOf(500);
  const options = (): PassOptions => ({
    client: mirror.client(),
    hubCache,
    network: "testnet",
    kashfAccount: KASHF,
    ledgerTopic: LEDGER,
    usdcTokenId: USDC,
    params: PARAMS,
    requestBudget: 400,
    ledger,
    cap,
    submit,
    nowMs: clock.ms,
    log: () => {},
  });
  const messages = () =>
    topic.map((m) => {
      const d = decodeMessage(m.text);
      if (!d.ok) throw new Error(d.error);
      return d.message;
    });
  return {
    mirror,
    w,
    clock,
    topic,
    capOf,
    options,
    messages,
    failAfterSubmits: (n: number) => {
      failAfter = submits + n;
    },
  };
}

/** The statement of one UTC day of Kashf's books, gathered afresh (what `kashf statement` does). */
async function rebuild(mirror: Mirror, day: string) {
  const b = utcDayBounds(day);
  const { input } = await gatherStatementInput({
    client: mirror.client(),
    hubCache: new HubCache(),
    subject: KASHF,
    network: "testnet",
    period: b,
    asOf: b.to,
    params: PARAMS,
    requestBudget: 400,
  });
  return buildStatement(input);
}

const entries = (ms: HcsMessage[]) => ms.filter((m): m is Entry => m.t === "ENTRY");
const dailies = (ms: HcsMessage[]) => ms.filter((m): m is Daily => m.t === "DAILY");

describe("runPass", () => {
  it("books the closed day (ENTRYs then DAILY) and today's lines so far", async () => {
    const k = setup();
    const r = await runPass(k.options());
    const ms = k.messages();
    expect(r.partialDays).toEqual([]);
    expect(ms.map((m) => m.t)).toEqual(["ENTRY", "ENTRY", "DAILY", "ENTRY"]);
    expect(entries(ms).map((e) => [e.column, e.kind])).toEqual([
      ["owner", "transfer"],
      ["external", "sale"],
      ["other", "transfer"],
    ]);
    expect(dailies(ms).map((d) => d.day)).toEqual(["2026-12-03"]);
    expect(r.posted.map((p) => [p.t, p.day])).toEqual([
      ["ENTRY", "2026-12-03"],
      ["ENTRY", "2026-12-03"],
      ["DAILY", "2026-12-03"],
      ["ENTRY", "2026-12-04"],
    ]);
  });

  it("posts nothing new when run a second time", async () => {
    const k = setup();
    await runPass(k.options());
    const before = k.topic.length;
    k.clock.ms += 60_000;
    const again = await runPass(k.options());
    expect(again.posted).toEqual([]);
    expect(again.skippedDays).toBe(1);
    expect(k.topic.length).toBe(before);
  });

  it("posts nothing new after a restart either (state read back from the topic)", async () => {
    const k = setup();
    await runPass(k.options());
    const before = k.topic.length;
    k.clock.ms += 60_000;
    const fresh = { ...k.options(), ledger: new LedgerState(KASHF), hubCache: new HubCache() };
    expect((await runPass(fresh)).posted).toEqual([]);
    expect(k.topic.length).toBe(before);
  });

  it("writes a DAILY equal to the day's statement rebuilt from the mirror", async () => {
    const k = setup();
    await runPass(k.options());
    const daily = dailies(k.messages())[0];
    const s = await rebuild(k.mirror, "2026-12-03");
    expect(daily?.hash).toBe(statementHash(s));
    expect(daily?.customers).toBe(s.customers.length);
    expect(daily?.totals).toEqual({
      HBAR: {
        ext: s.totals.HBAR?.external,
        rel: s.totals.HBAR?.related,
        own: s.totals.HBAR?.ownerIn,
        oth: s.totals.HBAR?.other,
        cost: s.totals.HBAR?.costs,
        net: s.totals.HBAR?.net,
      },
      [USDC]: { ext: "100000", rel: "0", own: "0", oth: "0", cost: "0", net: "100000" },
    });
    expect(daily?.totals.HBAR?.own).toBe("20000000000");
  });

  it("closes yesterday the next day: its DAILY counts the ledger fees, which get no ENTRY", async () => {
    const k = setup();
    await runPass(k.options());
    const dec4Submits = k.topic.length;
    k.clock.ms = (DEC5 + 3_600) * 1000;
    const r = await runPass(k.options());
    expect(r.posted.map((p) => [p.t, p.day])).toEqual([["DAILY", "2026-12-04"]]);
    const ms = k.messages();
    const keys = entries(ms).map(lineKey);
    expect(new Set(keys).size).toBe(keys.length);
    const dec4 = dailies(ms).find((d) => d.day === "2026-12-04");
    const s = await rebuild(k.mirror, "2026-12-04");
    expect(dec4?.hash).toBe(statementHash(s));
    // Every message posted on Dec 4 is a fee line of Dec 4's statement, and none has an ENTRY.
    const feeLines = s.lines.filter((l) => l.kind === "fee");
    expect(feeLines.length).toBe(dec4Submits);
    expect(
      entries(ms).filter((e) => e.kind === "fee" && e.ts.startsWith(String(DEC4).slice(0, 5))),
    ).toEqual([]);
    expect(dec4?.totals.HBAR?.cost).toBe(String(100_000 * dec4Submits));
  });

  it("finishes a pass that stopped halfway, posting each line once", async () => {
    const k = setup();
    k.failAfterSubmits(2);
    await expect(runPass(k.options())).rejects.toThrow("network down");
    expect(k.topic.length).toBe(2);
    k.failAfterSubmits(Infinity);
    k.clock.ms += 60_000;
    await runPass({ ...k.options(), ledger: new LedgerState(KASHF) });
    const ms = k.messages();
    expect(ms.map((m) => m.t)).toEqual(["ENTRY", "ENTRY", "DAILY", "ENTRY"]);
  });

  it("posts nothing for a day whose statement is partial", async () => {
    const k = setup();
    const r = await runPass({ ...k.options(), requestBudget: 2 });
    expect(r.partialDays).toEqual(["2026-12-03", "2026-12-04"]);
    expect(r.posted).toEqual([]);
    expect(k.topic.length).toBe(0);
  });

  it("stops at the daily HCS cap, counting what today's topics already hold", async () => {
    const k = setup();
    await runPass(k.options());
    const today = k.topic.length;
    k.clock.ms = (DEC5 + 3_600) * 1000;
    // A new day: yesterday's messages do not count; a cap of 0 stops the DAILY.
    await expect(runPass({ ...k.options(), cap: k.capOf(0) })).rejects.toThrow(
      "daily HCS cap of 0",
    );
    expect(k.topic.length).toBe(today);
    // Back on Dec 4 after a restart, with one new line to book and one ATTEST the API posted today:
    // the read-back counts both topics, so a cap of today + 1 is already used up.
    k.clock.ms = (DEC4 + 50_000) * 1000;
    k.w.tx({
      payer: DUST,
      at: DEC4 + 40_000,
      hbar: [
        [DUST, -1],
        [KASHF, 1],
      ],
    });
    k.mirror.post(ATTEST, KASHF, "{}", DEC4 + 45_000);
    const restarted = { ...k.options(), cap: k.capOf(today + 1), ledger: new LedgerState(KASHF) };
    await expect(runPass(restarted)).rejects.toThrow(`daily HCS cap of ${today + 1}`);
    expect(k.topic.length).toBe(today);
  });
});
