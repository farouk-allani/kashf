import { describe, expect, it } from "vitest";
import {
  type Attest,
  type Daily,
  decodeMessage,
  decodeMirrorMessage,
  encodeMessage,
  type Entry,
  MAX_MESSAGE_BYTES,
  messageAssets,
  type Policy,
} from "../src/hcs.ts";
import { MAX_ENTITY_CHARS } from "../src/statement.ts";

// The largest values each field can take (from the T1.5 spike): the largest entity IDs Hedera
// allows, 20-digit amounts, nanosecond timestamps, three assets and a 128-character ENS name.
const MAX_ID = "32767.65535.274877906943";
const TOKEN_2 = "32767.65535.274877906942";
const AMOUNT = "99999999999999999999";
const TS = "9999999999.999999999";
const MIRROR_TX = `${MAX_ID}-9999999999-999999999`;
const HASH = "f".repeat(64);
const assets = () => ({ HBAR: AMOUNT, [MAX_ID]: AMOUNT, [TOKEN_2]: AMOUNT });

function worstAttest(entityChars = MAX_ENTITY_CHARS): Attest {
  return {
    v: 1,
    t: "ATTEST",
    subject: MAX_ID,
    net: "mainnet",
    entity: `${"a".repeat(entityChars - 4)}.eth`,
    from: TS,
    to: TS,
    asOf: TS,
    method: "kashf-1",
    ext: assets(),
    rel: assets(),
    cost: assets(),
    customers: 999999999,
    payers: 999999999,
    hash: HASH,
    payTx: `${MAX_ID}@9999999999.999999999`,
  };
}

const worstEntry: Entry = {
  v: 1,
  t: "ENTRY",
  tx: MIRROR_TX,
  ts: TS,
  dir: "out",
  cp: MAX_ID,
  asset: TOKEN_2,
  amount: AMOUNT,
  kind: "transfer",
  column: "external",
};

const dailyTotals = () => ({
  ext: AMOUNT,
  rel: AMOUNT,
  own: `-${AMOUNT}`,
  oth: AMOUNT,
  cost: AMOUNT,
  net: `-${AMOUNT}`,
});

const worstDaily: Daily = {
  v: 1,
  t: "DAILY",
  day: "2026-12-04",
  totals: { HBAR: dailyTotals(), [MAX_ID]: dailyTotals(), [TOKEN_2]: dailyTotals() },
  customers: 999999999,
  hash: HASH,
  method: "kashf-2",
};

const worstPolicy: Policy = {
  v: 1,
  t: "POLICY",
  state: "WindDown",
  prev: "Lean",
  balances: { hbar: AMOUNT, usdc: AMOUNT },
  avgDailyCost: "99999999.999999",
  runwayDays: "99999999.99",
  priceFactor: "1.5",
  noteMode: "none",
  reason: "x".repeat(200),
  final: HASH,
};

const bytes = (text: string) => Buffer.byteLength(text, "utf8");

describe("worst-case messages fit in one HCS chunk", () => {
  it.each([
    ["ATTEST (128-char entity, 3 assets)", worstAttest()],
    ["ENTRY", worstEntry],
    ["DAILY (3 assets)", worstDaily],
    ["POLICY (200-char reason)", worstPolicy],
  ])("%s", (_label, message) => {
    const text = encodeMessage(message);
    expect(bytes(text)).toBeLessThanOrEqual(MAX_MESSAGE_BYTES);
  });

  it("the worst ATTEST is the T1.5 size or less (936 bytes)", () => {
    expect(bytes(encodeMessage(worstAttest()))).toBeLessThanOrEqual(936);
  });

  it("refuses an entity over 128 characters before it could overflow", () => {
    expect(() => encodeMessage(worstAttest(MAX_ENTITY_CHARS + 1))).toThrow(/capped at 128/);
  });

  it("refuses a fourth asset in an ATTEST amount map", () => {
    const a = worstAttest();
    a.ext["32767.65535.274877906941"] = AMOUNT;
    expect(() => encodeMessage(a)).toThrow(/at most 3 assets/);
  });
});

describe("encodeMessage", () => {
  it("refuses anything over 1000 bytes even if valid", () => {
    const p = { ...worstPolicy, reason: "✓".repeat(200) }; // 600 bytes of reason
    const fat = { ...p, avgDailyCost: "9".repeat(300) };
    expect(() => encodeMessage(fat)).toThrow(/bytes; the limit is 1000/);
  });

  it("refuses an invalid message", () => {
    expect(() => encodeMessage({ ...worstEntry, column: "nope" } as unknown as Entry)).toThrow();
  });

  it("writes canonical JSON (sorted keys), the same bytes every time", () => {
    const text = encodeMessage(worstEntry);
    expect(text.startsWith('{"amount":')).toBe(true);
    expect(encodeMessage({ ...worstEntry })).toBe(text);
  });
});

describe("decoding", () => {
  it("round-trips every message type through the mirror's base64", () => {
    for (const m of [worstAttest(), worstEntry, worstDaily, worstPolicy]) {
      const base64 = Buffer.from(encodeMessage(m), "utf8").toString("base64");
      expect(decodeMirrorMessage(base64)).toEqual({ ok: true, message: m });
    }
  });

  it("keeps non-ASCII text intact", () => {
    const m = { ...worstPolicy, reason: "runway under 7 days ✓ كشف" };
    const base64 = Buffer.from(encodeMessage(m), "utf8").toString("base64");
    expect(decodeMirrorMessage(base64)).toEqual({ ok: true, message: m });
  });

  it("reads ATTESTs of both methods and refuses an unknown one (ADR-027)", () => {
    const of = (method: string) => decodeMessage(JSON.stringify({ ...worstAttest(), method }));
    expect(of("kashf-1").ok).toBe(true);
    expect(of("kashf-2").ok).toBe(true);
    expect(of("kashf-3").ok).toBe(false);
  });

  it("reads a DAILY posted before kashf-2, which names no method", () => {
    const { method: _, ...old } = worstDaily;
    expect(decodeMessage(JSON.stringify(old))).toEqual({ ok: true, message: old });
  });

  it("reports, never throws, on bad input", () => {
    expect(decodeMessage("not json").ok).toBe(false);
    expect(decodeMessage('{"v":1,"t":"HELLO"}').ok).toBe(false);
    expect(decodeMirrorMessage("@@@").ok).toBe(false);
    expect(decodeMirrorMessage(Buffer.from([0xff, 0xfe]).toString("base64")).ok).toBe(false);
  });
});

describe("messageAssets", () => {
  it("puts HBAR first, then USDC, then the rest by ID, and keeps at most three", () => {
    expect(messageAssets(["0.0.9002", "0.0.8001", "0.0.9001", "HBAR"], "0.0.8001")).toEqual([
      "HBAR",
      "0.0.8001",
      "0.0.9001",
    ]);
    expect(messageAssets(["0.0.9002", "0.0.9001", "0.0.9001"], "0.0.8001")).toEqual([
      "0.0.9001",
      "0.0.9002",
    ]);
  });
});
