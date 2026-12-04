// A valid ATTEST with made-up IDs.
import type { Attest } from "@kashf/core";

export function sampleAttest(o: Partial<Attest> = {}): Attest {
  return {
    v: 1,
    t: "ATTEST",
    subject: "0.0.5001",
    net: "testnet",
    from: "1796342400.000000000",
    to: "1796385600.000000000",
    asOf: "1796385600.000000000",
    method: "kashf-1",
    ext: { "0.0.8001": "250000" },
    rel: { "0.0.8001": "100000" },
    cost: {},
    customers: 1,
    payers: 1,
    hash: "a".repeat(64),
    payTx: "0.0.7001@1796400000.000000123",
    ...o,
  };
}
