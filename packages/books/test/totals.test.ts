import { NO_LINK_LIMIT } from "@kashf/core";
import { describe, expect, it } from "vitest";
import type { ClassifiedLine } from "../src/columns.ts";
import { statementLimits, totalsByAsset } from "../src/totals.ts";
import { SUBJECT, T0, TREASURY, USDC, ts } from "./build.ts";

let n = 0;
function l(
  column: ClassifiedLine["column"],
  dir: "in" | "out",
  amount: bigint,
  asset = USDC,
): ClassifiedLine {
  n += 1;
  return {
    tx: `0.0.6001-${T0}-${String(n).padStart(9, "0")}`,
    ts: ts(T0, n),
    dir,
    account: SUBJECT,
    counterparty: column === "cost" && asset === "HBAR" ? null : "0.0.6001",
    asset,
    amount,
    kind: "transfer",
    column,
    evidence: [],
  };
}

describe("totalsByAsset", () => {
  it("sums every column per asset, net = external − costs", () => {
    const totals = totalsByAsset([
      l("external", "in", 100n),
      l("external", "in", 50n),
      l("related", "in", 70n),
      l("other", "in", 3n),
      l("cost", "out", 20n),
      l("owner", "in", 1_000n),
      l("owner", "out", 400n),
    ]);
    expect(totals).toEqual({
      [USDC]: {
        external: "150",
        related: "70",
        internal: "0",
        ownerIn: "1000",
        ownerOut: "400",
        other: "3",
        costs: "20",
        net: "130",
      },
    });
  });

  it("keeps assets apart and lets net go negative", () => {
    const totals = totalsByAsset([l("cost", "out", 500n, "HBAR"), l("external", "in", 10n)]);
    expect(totals.HBAR?.net).toBe("-500");
    expect(totals[USDC]?.net).toBe("10");
  });

  it("counts a move between declared accounts once, as internal", () => {
    const inSide = { ...l("internal", "in", 300n), counterparty: TREASURY };
    const outSide = { ...l("internal", "out", 300n), account: TREASURY, counterparty: SUBJECT };
    expect(totalsByAsset([inSide, outSide])[USDC]).toMatchObject({ internal: "300", net: "0" });
  });

  it("is empty with no lines", () => {
    expect(totalsByAsset([])).toEqual({});
  });
});

describe("statementLimits", () => {
  it("always says that no link found is not proof of independence", () => {
    expect(statementLimits()[0]).toBe(NO_LINK_LIMIT);
  });
  it("says partial when the fact gatherer stopped early", () => {
    expect(statementLimits({ reason: "request budget reached" }).at(-1)).toBe(
      "partial: request budget reached; totals cover only what was read.",
    );
  });
});
