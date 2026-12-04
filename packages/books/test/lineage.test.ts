import { describe, expect, it } from "vitest";
import { ancestors, lineageLink } from "../src/links.ts";
import type { Facts } from "../src/input.ts";
import { emptyFacts } from "./build.ts";

const SELLER = "0.0.5001";
const BUYER = "0.0.6001";
const X = "0.0.6100";
const Y = "0.0.6101";
const Z = "0.0.6102";
const HUB = "0.0.6900";

function facts(creators: Record<string, string | null>, hubs: string[] = []): Facts {
  return { ...emptyFacts(), creators, hubs: Object.fromEntries(hubs.map((h) => [h, true])) };
}

describe("ancestors", () => {
  it("walks creators up to the hop limit", () => {
    const f = facts({ [BUYER]: X, [X]: Y, [Y]: Z, [Z]: "0.0.6103" });
    expect(ancestors(BUYER, f, 3)).toEqual([X, Y, Z]);
  });
  it("stops before a hub, a system account, an unknown creator and a loop", () => {
    expect(ancestors(BUYER, facts({ [BUYER]: X, [X]: HUB }, [HUB]), 3)).toEqual([X]);
    expect(ancestors(BUYER, facts({ [BUYER]: X, [X]: "0.0.2" }), 3)).toEqual([X]);
    expect(ancestors(BUYER, facts({ [BUYER]: null }), 3)).toEqual([]);
    expect(ancestors(BUYER, facts({ [BUYER]: X, [X]: BUYER }), 3)).toEqual([X]);
  });
});

describe("lineageLink", () => {
  it("links a buyer created by the seller", () => {
    expect(lineageLink(BUYER, SELLER, facts({ [BUYER]: SELLER }), 3)).toEqual({
      signal: "lineage",
      path: [BUYER, "created by", SELLER],
      detail: "created by the other account",
    });
  });

  it("links a buyer two hops below the seller", () => {
    const link = lineageLink(BUYER, SELLER, facts({ [BUYER]: X, [X]: SELLER }), 3);
    expect(link?.path).toEqual([BUYER, "created by", X, "created by", SELLER]);
  });

  it("links an account that created the other's creator", () => {
    const link = lineageLink(SELLER, BUYER, facts({ [BUYER]: X, [X]: SELLER }), 3);
    expect(link?.path).toEqual([SELLER, "created", X, "created", BUYER]);
  });

  it("links siblings (same non-hub creator)", () => {
    const link = lineageLink(BUYER, SELLER, facts({ [BUYER]: X, [SELLER]: X }), 3);
    expect(link).toEqual({
      signal: "lineage",
      path: [BUYER, "created by", X, "created", SELLER],
      detail: "same creator",
    });
  });

  it("links cousins through the nearest common creator", () => {
    const f = facts({ [BUYER]: X, [X]: Z, [SELLER]: Y, [Y]: Z });
    expect(lineageLink(BUYER, SELLER, f, 3)?.path).toEqual([
      BUYER,
      "created by",
      X,
      "created by",
      Z,
      "created",
      Y,
      "created",
      SELLER,
    ]);
  });

  it("does not link accounts that meet only at a hub", () => {
    expect(lineageLink(BUYER, SELLER, facts({ [BUYER]: HUB, [SELLER]: HUB }, [HUB]), 3)).toBeNull();
  });

  it("does not link beyond the hop limit", () => {
    const f = facts({ [BUYER]: X, [X]: Y, [Y]: Z, [Z]: SELLER });
    expect(lineageLink(BUYER, SELLER, f, 3)).toBeNull();
    expect(lineageLink(BUYER, SELLER, f, 4)?.signal).toBe("lineage");
  });

  it("does not link an account to itself or strangers", () => {
    expect(lineageLink(SELLER, SELLER, facts({}), 3)).toBeNull();
    expect(lineageLink(BUYER, SELLER, facts({ [BUYER]: X, [SELLER]: Y }), 3)).toBeNull();
  });
});
