import { QuoteQuery } from "@kashf/core";
import { describe, expect, it } from "vitest";
import {
  QUOTE_WINDOW_DAYS,
  parseTarget,
  quoteUrl,
  readPageState,
  writePageState,
} from "../src/lib/url.ts";

// Placeholder account in the shard.realm.num form; not a real account.
const account = ["0", "0", "4242"].join(".");
const now = Date.UTC(2026, 11, 5, 9, 41, 7);

describe("quoteUrl", () => {
  it("asks the network's API for the last 30 days up to the next UTC midnight", () => {
    const u = new URL(quoteUrl("https://api.example", account, "testnet", now));
    expect(u.origin + u.pathname).toBe("https://api.example/v1/quote");
    expect(Object.fromEntries(u.searchParams)).toEqual({
      account,
      from: "2026-11-05T00:00:00Z",
      to: "2026-12-06T00:00:00Z",
      network: "testnet",
    });
    expect(QUOTE_WINDOW_DAYS).toBe(30);
  });

  it("builds a query the API accepts", () => {
    const u = new URL(quoteUrl("https://api.example", account, "mainnet", now));
    expect(QuoteQuery.safeParse(Object.fromEntries(u.searchParams)).success).toBe(true);
  });

  it("is the same link all day long", () => {
    const late = Date.UTC(2026, 11, 5, 23, 59, 59);
    expect(quoteUrl("https://api.example", account, "testnet", late)).toBe(
      quoteUrl("https://api.example", account, "testnet", now),
    );
  });
});

describe("page state", () => {
  it("takes an account ID or an ENS name from the check box", () => {
    expect(parseTarget(` ${account} `)).toEqual({ account });
    expect(parseTarget(" Example-Entity.ETH ")).toEqual({ name: "example-entity.eth" });
    expect(parseTarget("not an agent")).toBeNull();
  });

  it("links a name, which wins over an account", () => {
    const s = readPageState(`?net=testnet&name=Example-Entity.eth&account=${account}`);
    expect(s).toEqual({ network: "testnet", account: null, name: "example-entity.eth" });
    expect(writePageState(s, "mainnet")).toBe("?net=testnet&name=example-entity.eth");
  });

  it("still reads the API's account link", () => {
    const s = readPageState(`?net=testnet&account=${account}`);
    expect(s).toEqual({ network: "testnet", account, name: null });
    expect(writePageState(s, "testnet")).toBe(`?account=${account}`);
  });
});
