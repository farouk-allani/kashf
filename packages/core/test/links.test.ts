import { describe, expect, it } from "vitest";
import {
  hashscanAccount,
  hashscanAtTimestamp,
  hashscanToken,
  hashscanTopic,
  hashscanTx,
  labelledLink,
  txIdForHashscan,
} from "../src/links.ts";

describe("HashScan links", () => {
  it("converts a mirror transaction ID to the HashScan form", () => {
    expect(txIdForHashscan("0.0.7001-1796384171-754043167")).toBe("0.0.7001@1796384171.754043167");
    expect(txIdForHashscan("0.0.7001@1796384171.754043167")).toBe("0.0.7001@1796384171.754043167");
  });

  it("links a transaction from either ID form to the same URL", () => {
    const url = "https://hashscan.io/mainnet/transaction/0.0.7001@1796384171.754043167";
    expect(hashscanTx("mainnet", "0.0.7001-1796384171-754043167")).toBe(url);
    expect(hashscanTx("mainnet", "0.0.7001@1796384171.754043167")).toBe(url);
  });

  it("links accounts, topics, tokens and timestamps per network", () => {
    expect(hashscanAccount("testnet", "0.0.5001")).toBe(
      "https://hashscan.io/testnet/account/0.0.5001",
    );
    expect(hashscanTopic("mainnet", "0.0.9001")).toBe("https://hashscan.io/mainnet/topic/0.0.9001");
    expect(hashscanToken("mainnet", "0.0.8001")).toBe("https://hashscan.io/mainnet/token/0.0.8001");
    expect(hashscanAtTimestamp("testnet", "1796384180.000000001")).toBe(
      "https://hashscan.io/testnet/transaction/1796384180.000000001",
    );
  });

  it("labels a link with its network", () => {
    expect(labelledLink("mainnet", "https://hashscan.io/mainnet/topic/0.0.9001")).toBe(
      "https://hashscan.io/mainnet/topic/0.0.9001 (mainnet)",
    );
  });
});
