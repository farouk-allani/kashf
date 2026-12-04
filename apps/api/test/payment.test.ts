import { describe, expect, it } from "vitest";
import type { PaymentPayload } from "@x402/core/types";
import { paymentFacts } from "../src/payment.ts";
import { FEE_PAYER, transferBase64 } from "./hedera-tx.ts";

const KASHF = "0.0.5100";
const BUYER = "0.0.6001";
const USDC = "0.0.8001";

const payload = (transaction: unknown): PaymentPayload => ({
  x402Version: 2,
  accepted: {
    scheme: "exact",
    network: "hedera:testnet",
    asset: USDC,
    amount: "100000",
    payTo: KASHF,
    maxTimeoutSeconds: 60,
    extra: {},
  },
  payload: { transaction },
});

describe("paymentFacts", () => {
  it("reads the one debited account and the transaction ID (USDC)", async () => {
    const t = await transferBase64({
      legs: [],
      tokenLegs: [
        [USDC, BUYER, -100000],
        [USDC, KASHF, 100000],
      ],
    });
    expect(paymentFacts(payload(t.base64))).toEqual({ payer: BUYER, payTx: t.txId });
    expect(t.txId.startsWith(`${FEE_PAYER}@`)).toBe(true);
  });

  it("reads an HBAR payment", async () => {
    const t = await transferBase64({
      legs: [
        [BUYER, -83_333_334],
        [KASHF, 83_333_334],
      ],
    });
    expect(paymentFacts(payload(t.base64))).toEqual({ payer: BUYER, payTx: t.txId });
  });

  it("refuses a payment debited from two accounts", async () => {
    const t = await transferBase64({
      legs: [
        [BUYER, -50],
        ["0.0.6002", -50],
        [KASHF, 100],
      ],
    });
    expect(paymentFacts(payload(t.base64))).toEqual({
      error: "The payment must come from exactly one account.",
    });
  });

  it("refuses a missing or unreadable transaction", () => {
    expect("error" in paymentFacts(payload(undefined))).toBe(true);
    expect("error" in paymentFacts(payload("bm90IGEgdHg="))).toBe(true);
  });
});
