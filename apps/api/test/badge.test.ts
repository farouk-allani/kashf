import { afterEach, describe, expect, it } from "vitest";
import { canonicalJSON } from "@kashf/core";
import { createApp } from "../src/app.ts";
import { AttestationIndex } from "../src/attestations.ts";
import { badgeSvg, badgeText } from "../src/badge.ts";
import { serve } from "./serve.ts";
import { sampleAttest } from "./samples.ts";
import { Mirror, T0, USDC } from "./stubs.ts";

const TOPIC = "0.0.5200";
const KASHF = "0.0.5100";

let close: (() => Promise<void>) | undefined;
afterEach(async () => {
  await close?.();
  close = undefined;
});

describe("badgeText", () => {
  it("shows external revenue per asset and distinct customers", () => {
    expect(badgeText(sampleAttest(), USDC)).toBe(
      "external revenue 0.25 USDC · 1 customer · testnet",
    );
    expect(
      badgeText(
        sampleAttest({
          net: "mainnet",
          ext: { HBAR: "150000000", [USDC]: "1000000" },
          customers: 3,
        }),
        USDC,
      ),
    ).toBe("external revenue 1.5 HBAR + 1 USDC · 3 customers");
    expect(badgeText(sampleAttest({ ext: {}, customers: 0 }), USDC)).toBe(
      "external revenue 0 · 0 customers · testnet",
    );
    expect(badgeText(undefined, USDC)).toBe("no statement yet");
  });

  it("escapes every value in the SVG", () => {
    const svg = badgeSvg({ label: "Kashf", text: "<b>&</b>", link: 'https://x.test/?a="1"' });
    expect(svg).toContain("&lt;b&gt;&amp;&lt;/b&gt;");
    expect(svg).toContain('href="https://x.test/?a=&quot;1&quot;"');
    expect(svg).not.toContain("<b>");
  });
});

describe("GET /v1/badge/:account.svg", () => {
  async function api() {
    const m = new Mirror();
    m.post(TOPIC, KASHF, canonicalJSON(sampleAttest({ subject: "0.0.5001" })), T0 + 1);
    m.post(
      TOPIC,
      KASHF,
      canonicalJSON(sampleAttest({ subject: "0.0.5001", ext: { [USDC]: "500000" }, customers: 2 })),
      T0 + 2,
    );
    const index = new AttestationIndex({
      client: m.client(),
      topicId: TOPIC,
      network: "testnet",
      kashfAccount: KASHF,
    });
    const s = await serve(
      createApp({
        trustProxy: 0,
        rateLimitPerHour: 100,
        attestations: { index, network: "testnet", usdcTokenId: USDC },
      }),
    );
    close = s.close;
    return s.url;
  }

  it("renders the latest ATTEST as an SVG that links to it", async () => {
    const r = await fetch(`${await api()}/v1/badge/0.0.5001.svg`);
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toContain("image/svg+xml");
    const svg = await r.text();
    expect(svg.startsWith("<svg")).toBe(true);
    expect(svg).toContain("external revenue 0.5 USDC · 2 customers · testnet");
    expect(svg).toContain(`href="https://hashscan.io/testnet/transaction/${T0 + 2}.000000002"`);
  });

  it("renders 'no statement yet' for an account without one", async () => {
    const svg = await (await fetch(`${await api()}/v1/badge/0.0.5999.svg`)).text();
    expect(svg).toContain("no statement yet");
    expect(svg).not.toContain("href=");
  });

  it("refuses a bad account ID", async () => {
    expect((await fetch(`${await api()}/v1/badge/alice.svg`)).status).toBe(400);
  });
});
