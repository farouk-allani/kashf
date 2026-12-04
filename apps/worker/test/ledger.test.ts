import { describe, expect, it } from "vitest";
import { canonicalJSON, decodeMessage, type Daily, type Entry } from "@kashf/core";
import type { TopicMessage } from "@kashf/mirror";
import { LedgerState } from "../src/ledger.ts";
import { lineKey } from "../src/messages.ts";

const KASHF = "0.0.7100";
const entry: Entry = {
  v: 1,
  t: "ENTRY",
  tx: "0.0.6001-1796310000-000000001",
  ts: "1796310001.000000001",
  dir: "in",
  cp: "0.0.6001",
  asset: "HBAR",
  amount: "5",
  kind: "transfer",
  column: "other",
};
const daily: Daily = {
  v: 1,
  t: "DAILY",
  day: "2026-12-03",
  totals: {},
  customers: 0,
  hash: "c".repeat(64),
};
const msg = (seq: number, at: number, body: unknown, payer = KASHF): TopicMessage => ({
  sequence: seq,
  consensusTimestamp: `${at}.000000005`,
  payer,
  decoded: decodeMessage(typeof body === "string" ? body : canonicalJSON(body)),
});
const T_DEC4 = 1796342400; // 2026-12-04T00:00:00Z

describe("LedgerState", () => {
  it("records ENTRY keys, DAILY days, ledger timestamps and messages per day", () => {
    const s = new LedgerState(KASHF);
    s.apply({
      messages: [
        msg(1, T_DEC4 - 10, entry),
        msg(2, T_DEC4 + 10, daily),
        msg(3, T_DEC4 + 20, entry),
      ],
      lastSequence: 3,
    });
    expect([...s.entries]).toEqual([lineKey(entry)]);
    expect([...s.days]).toEqual(["2026-12-03"]);
    expect(s.ledgerTimestamps.has(`${T_DEC4 + 10}.000000005`)).toBe(true);
    expect(Object.fromEntries(s.perDay)).toEqual({ "2026-12-03": 1, "2026-12-04": 2 });
    expect(s.lastSequence).toBe(3);
    expect(s.invalid).toBe(0);
  });

  it("ignores messages paid by anyone but KASHF, and invalid ones", () => {
    const s = new LedgerState(KASHF);
    s.apply({
      messages: [msg(1, T_DEC4, entry, "0.0.7999"), msg(2, T_DEC4, "not json")],
      lastSequence: 2,
    });
    expect(s.entries.size).toBe(0);
    expect(s.ledgerTimestamps.size).toBe(0);
    expect(s.invalid).toBe(2);
    expect(s.lastSequence).toBe(2);
  });

  it("keeps the cursor when a read brings nothing new", () => {
    const s = new LedgerState(KASHF);
    s.apply({ messages: [msg(4, T_DEC4, daily)], lastSequence: 4 });
    s.apply({ messages: [], lastSequence: 4 });
    expect(s.lastSequence).toBe(4);
  });
});
