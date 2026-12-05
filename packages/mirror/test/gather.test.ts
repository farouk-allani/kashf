import { buildStatement, statementHash } from "@kashf/books";
import { describe, expect, it } from "vitest";
import { MirrorClient } from "../src/client.ts";
import { gatherStatementInput, UnknownAccount } from "../src/gather.ts";
import { HubCache } from "../src/hubs.ts";
import { ts, World } from "./world.ts";

const DAY = 86_400;
const T = 1_796_300_000;
const HUB = "0.0.6900"; // a wallet provider: creates many accounts
const OWNER = "0.0.6100"; // opened the subject's account
const SUBJECT = "0.0.5001";
const STRANGER = "0.0.6201"; // opened by the hub, pays for a statement: external
const SIBLING = "0.0.6202"; // opened by the owner, pays: related (lineage)
const FUNDED = "0.0.6203"; // opened by the hub, funded by the subject before paying: related (funding)
const SUPPLIER = "0.0.6301"; // the subject pays it: cost
const FACILITATOR = "0.0.7001";
const USDC = "0.0.8001";
const params = { hops: 3, hubMin: 5, fundingWindowDays: 7, facilitatorFeePayers: [FACILITATOR] };

function world(): World {
  const w = new World().account(HUB, { creator: null, at: T - 900 * DAY });
  for (let i = 0; i < 6; i++) w.account(`0.0.69${10 + i}`, { creator: HUB, at: T - 800 * DAY + i });
  w.account(OWNER, { creator: HUB, at: T - 700 * DAY })
    .account(SUBJECT, { creator: OWNER, at: T - 30 * DAY })
    .account(STRANGER, { creator: HUB, at: T - 600 * DAY })
    .account(SIBLING, { creator: OWNER, at: T - 20 * DAY })
    .account(FUNDED, { creator: HUB, at: T - 500 * DAY })
    .account(SUPPLIER, { creator: HUB, at: T - 400 * DAY })
    .account(FACILITATOR, { creator: null, at: T - 900 * DAY });
  const sale = (at: number, payer: string, amount: number) =>
    w.tx({
      payer: FACILITATOR,
      at,
      tokens: [
        [USDC, payer, -amount],
        [USDC, SUBJECT, amount],
      ],
    });
  w.tx({
    payer: OWNER,
    at: T - 29 * DAY,
    hbar: [
      [OWNER, -100e8],
      [SUBJECT, 100e8],
    ],
  }); // capital
  sale(T + DAY, STRANGER, 50_000);
  sale(T + 2 * DAY, SIBLING, 50_000);
  w.tx({
    payer: SUBJECT,
    at: T + 2 * DAY + 10,
    tokens: [
      [USDC, SUBJECT, -40_000],
      [USDC, FUNDED, 40_000],
    ],
  });
  sale(T + 3 * DAY, FUNDED, 40_000);
  w.tx({
    payer: SUBJECT,
    at: T + 4 * DAY,
    tokens: [
      [USDC, SUBJECT, -10_000],
      [USDC, SUPPLIER, 10_000],
    ],
  });
  return w;
}

const client = (w: World) =>
  new MirrorClient({
    baseUrl: "https://mirror.test",
    maxRps: 1000,
    fetch: w.fetch,
    sleep: () => Promise.resolve(),
  });
const gather = (w: World, requestBudget = 400, hubCache = new HubCache()) =>
  gatherStatementInput({
    client: client(w),
    hubCache,
    subject: SUBJECT,
    network: "testnet",
    period: { from: ts(T), to: ts(T + 10 * DAY) },
    asOf: ts(T + 10 * DAY),
    params,
    requestBudget,
  });

describe("gatherStatementInput", () => {
  it("gathers what the engine needs, and the engine puts each payment in its column", async () => {
    const { input, requests } = await gather(world());
    expect(input.partial).toBeUndefined();
    expect(input.transactions).toHaveLength(5);
    expect(input.facts.creators[SUBJECT]).toBe(OWNER);
    expect(input.facts.creators[OWNER]).toBe(HUB);
    expect(input.facts.hubs).toMatchObject({ [OWNER]: false, [HUB]: true });
    expect(input.facts.fundingInto[FUNDED]).toEqual([{ from: SUBJECT, ts: ts(T + 2 * DAY + 10) }]);
    expect(requests).toBeLessThan(60);

    const s = buildStatement(input);
    const col = (cp: string, dir: string) =>
      s.lines.filter((l) => l.counterparty === cp && l.dir === dir).map((l) => l.column);
    expect(col(STRANGER, "in")).toEqual(["external"]);
    expect(col(SIBLING, "in")).toEqual(["related"]);
    expect(col(FUNDED, "in")).toEqual(["related"]);
    expect(col(SUPPLIER, "out")).toEqual(["cost"]);
    expect(s.customers.map((c) => c.id)).toEqual([STRANGER]);
    expect(s.totals[USDC]?.external).toBe("50000");
  });

  it("uses the facilitators in force at asOf: one added later leaves the hash as it was (ADR-029)", async () => {
    const w = world();
    const later = {
      ...params,
      facilitatorFeePayers: [FACILITATOR, `0.0.7002@${ts(T + 11 * DAY)}`],
    };
    const plain = await gather(w);
    const dated = await gatherStatementInput({
      client: client(w),
      hubCache: new HubCache(),
      subject: SUBJECT,
      network: "testnet",
      period: { from: ts(T), to: ts(T + 10 * DAY) },
      asOf: ts(T + 10 * DAY),
      params: later,
      requestBudget: 400,
    });
    expect(dated.input.params.facilitatorFeePayers).toEqual([FACILITATOR]);
    expect(buildStatement(dated.input).params.facilitators).toEqual([FACILITATOR]);
    expect(statementHash(buildStatement(dated.input))).toBe(
      statementHash(buildStatement(plain.input)),
    );
  });

  it("does not count a facilitator's payments as sales before its since date", async () => {
    const notYet = { ...params, facilitatorFeePayers: [`${FACILITATOR}@${ts(T + 11 * DAY)}`] };
    const { input } = await gatherStatementInput({
      client: client(world()),
      hubCache: new HubCache(),
      subject: SUBJECT,
      network: "testnet",
      period: { from: ts(T), to: ts(T + 10 * DAY) },
      asOf: ts(T + 10 * DAY),
      params: notYet,
      requestBudget: 400,
    });
    const s = buildStatement(input);
    expect(s.params.facilitators).toEqual([]);
    expect(s.customers).toEqual([]);
  });

  it("stops the lineage walk at a hub: two accounts opened by one wallet are not linked", async () => {
    const { input } = await gather(world());
    expect(input.facts.creators[STRANGER]).toBe(HUB);
    expect(input.facts.creators[HUB]).toBeUndefined();
  });

  it("gives the same statement hash on a second, cached run", async () => {
    const w = world();
    const cache = new HubCache();
    const first = await gather(w, 400, cache);
    const second = await gather(w, 400, cache);
    expect(statementHash(buildStatement(second.input))).toBe(
      statementHash(buildStatement(first.input)),
    );
  });

  it("marks the statement partial and lists every skipped check when the budget runs out", async () => {
    const { input, requests } = await gather(world(), 12);
    expect(requests).toBe(12);
    expect(input.partial?.reason).toBe("request budget of 12 reached");
    expect(input.partial?.skipped.length).toBeGreaterThan(0);
    expect(input.partial?.skipped.some((s) => s.startsWith("funding into "))).toBe(true);
    const s = buildStatement(input);
    expect(s.partial?.skipped).toEqual(input.partial?.skipped);
  });

  it("refuses an account the mirror does not know", async () => {
    const w = new World();
    await expect(gather(w)).rejects.toThrow(UnknownAccount);
  });

  it("asks only for well-formed account IDs", async () => {
    await expect(
      gatherStatementInput({
        client: client(world()),
        hubCache: new HubCache(),
        subject: "0.0.1/../../x",
        network: "testnet",
        period: { from: ts(T), to: ts(T + DAY) },
        asOf: ts(T + DAY),
        params,
        requestBudget: 10,
      }),
    ).rejects.toThrow("not an account ID");
  });
});

// The swap from the event's Discord, end to end: mirror stand-in → gatherer → engine (T3.6).
describe("a swap between two agents", () => {
  const PEER = "0.0.6401"; // opened by the hub: no creation link to the subject

  function swapWorld(first: "peer pays" | "subject pays"): World {
    const w = new World().account(HUB, { creator: null, at: T - 900 * DAY });
    for (let i = 0; i < 6; i++)
      w.account(`0.0.69${10 + i}`, { creator: HUB, at: T - 800 * DAY + i });
    w.account(OWNER, { creator: HUB, at: T - 700 * DAY })
      .account(SUBJECT, { creator: OWNER, at: T - 30 * DAY })
      .account(PEER, { creator: HUB, at: T - 600 * DAY })
      .account(FACILITATOR, { creator: null, at: T - 900 * DAY });
    const sale = (at: number, buyer: string, seller: string) =>
      w.tx({
        payer: FACILITATOR,
        at,
        tokens: [
          [USDC, buyer, -30_000],
          [USDC, seller, 30_000],
        ],
      });
    const [a, b] = first === "peer pays" ? [PEER, SUBJECT] : [SUBJECT, PEER];
    sale(T + DAY, a, b);
    sale(T + 3 * DAY, b, a);
    return w;
  }

  const sold = async (w: World) => {
    const { input } = await gather(w);
    expect(input.partial).toBeUndefined();
    const s = buildStatement(input);
    return s.lines.filter((l) => l.dir === "in" && l.counterparty === PEER);
  };

  it("peer buys first, the subject buys back 2 days later: the sale is related by round trip", async () => {
    const [line] = await sold(swapWorld("peer pays"));
    expect(line?.column).toBe("related");
    expect(line?.evidence.map((e) => e.signal)).toEqual(["roundTrip"]);
  });

  it("subject buys first, the peer buys 2 days later: the funding scan finds it", async () => {
    const w = swapWorld("subject pays");
    const { input } = await gather(w);
    expect(input.facts.fundingInto[PEER]).toEqual([{ from: SUBJECT, ts: ts(T + DAY) }]);
    const [line] = await sold(w);
    expect(line?.column).toBe("related");
    expect(line?.evidence.map((e) => e.signal)).toEqual(["funding"]);
  });
});
