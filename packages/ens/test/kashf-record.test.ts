import { describe, expect, it } from "vitest";
import {
  encodeKashfRecord,
  kashfRecordCurrent,
  kashfRecordFor,
  parseKashfRecord,
} from "../src/kashf-record.ts";

const FIELDS = {
  from: "2026-12-05T00:00:00.000Z",
  to: "2026-12-05T20:00:00.000Z",
  ext: "0.1 USDC",
  customers: 1,
  rel: "0.05 USDC",
  attest: "https://hashscan.io/testnet/transaction/1796494260.348135384",
};

describe("the kashf record", () => {
  it("runs 30 days past the period end", () => {
    const r = kashfRecordFor(FIELDS);
    expect(r).toEqual({ v: 1, ...FIELDS, until: "2027-01-04T20:00:00.000Z" });
    expect(kashfRecordCurrent(r, Date.parse("2027-01-04T19:59:59Z"))).toBe(true);
    expect(kashfRecordCurrent(r, Date.parse("2027-01-04T20:00:00Z"))).toBe(false);
  });

  it("writes the same text for the same statement, fields in the documented order", () => {
    const text = encodeKashfRecord(kashfRecordFor(FIELDS));
    expect(text).toBe(
      '{"v":1,"from":"2026-12-05T00:00:00.000Z","to":"2026-12-05T20:00:00.000Z","ext":"0.1 USDC",' +
        '"customers":1,"rel":"0.05 USDC","attest":"https://hashscan.io/testnet/transaction/' +
        '1796494260.348135384","until":"2027-01-04T20:00:00.000Z"}',
    );
    expect(parseKashfRecord(text)).toEqual(kashfRecordFor(FIELDS));
  });

  it("refuses a period that is not two UTC date-times", () => {
    expect(() => kashfRecordFor({ ...FIELDS, to: "2026-12-05" })).toThrow(/ISO 8601/);
  });

  it.each([
    ["absent", ""],
    ["not JSON", "{"],
    ["another version", JSON.stringify({ ...kashfRecordFor(FIELDS), v: 2 })],
    ["an extra field", JSON.stringify({ ...kashfRecordFor(FIELDS), score: 1 })],
    ["a missing field", JSON.stringify({ ...kashfRecordFor(FIELDS), rel: undefined })],
    ["a negative count", JSON.stringify({ ...kashfRecordFor(FIELDS), customers: -1 })],
    ["a non-https link", JSON.stringify({ ...kashfRecordFor(FIELDS), attest: "javascript:x" })],
    ["a bad date", JSON.stringify({ ...kashfRecordFor(FIELDS), until: "soon" })],
  ])("reads %s as no record", (_label, text) => {
    expect(parseKashfRecord(text)).toBeNull();
  });
});
