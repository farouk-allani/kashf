// Replays a recorded, anonymized mirror pass: Kashf's own mainnet account from its creation through
// launch (owner capital, setup fees, a 1-tinybar airdrop). The gatherer and the engine run unchanged.
import { readFileSync } from "node:fs";
import { buildStatement, statementHash } from "@kashf/books";
import { describe, expect, it } from "vitest";
import { MirrorClient } from "../src/client.ts";
import { gatherStatementInput } from "../src/gather.ts";
import { HubCache } from "../src/hubs.ts";
import { replayFetch } from "../src/replay.ts";

type Recording = {
  network: "mainnet";
  subject: string;
  asOf: string;
  responses: Record<string, unknown>;
};
const rec = JSON.parse(
  readFileSync(new URL("../fixtures/kashf-mainnet-launch.anon.json", import.meta.url), "utf8"),
) as Recording;
async function replay(requestBudget = 400) {
  const client = new MirrorClient({
    baseUrl: "https://mirror.test",
    maxRps: 1000,
    fetch: replayFetch(rec.responses),
  });
  const info = rec.responses[`/api/v1/accounts/${rec.subject}?transactions=false`] as {
    created_timestamp: string;
  };
  return gatherStatementInput({
    client,
    hubCache: new HubCache(),
    subject: rec.subject,
    network: rec.network,
    period: { from: info.created_timestamp, to: rec.asOf },
    asOf: rec.asOf,
    params: { hops: 3, hubMin: 25, fundingWindowDays: 7, facilitatorFeePayers: ["0.0.7001"] },
    requestBudget,
  });
}

describe("recorded fixture: Kashf's mainnet launch", () => {
  it("replays completely and books capital as owner, the airdrop as other, fees as cost", async () => {
    const { input, requests } = await replay();
    expect(input.partial).toBeUndefined();
    expect(requests).toBe(30);
    const s = buildStatement(input);
    expect(s.totals["HBAR"]).toMatchObject({
      external: "0",
      related: "0",
      ownerIn: "20000000000",
      other: "1",
      costs: "229517807",
    });
    const usdc = Object.entries(s.totals).find(([asset]) => asset !== "HBAR")?.[1];
    expect(usdc).toMatchObject({ external: "0", ownerIn: "2000000" });
    expect(s.customers).toEqual([]);
    expect(Object.keys(s.totals)).toHaveLength(2);
  });

  it("gives the same hash on every replay", async () => {
    const a = statementHash(buildStatement((await replay()).input));
    const b = statementHash(buildStatement((await replay()).input));
    expect(a).toBe(b);
  });

  it("says partial and lists what it skipped when the request budget runs out", async () => {
    const { input, requests } = await replay(10);
    expect(requests).toBe(10);
    expect(input.partial?.reason).toBe("request budget of 10 reached");
    expect(input.partial?.skipped.length).toBeGreaterThan(0);
    for (const item of input.partial?.skipped ?? []) {
      expect(item).toMatch(
        /^(account info of|creator of|hub check of|key holders of|funding into|transactions of) /,
      );
    }
    expect(buildStatement(input).partial).toEqual(input.partial);
  });
});
