import { PrivateKey } from "@hiero-ledger/sdk";
import { encodePaymentRequiredHeader, encodePaymentResponseHeader } from "@x402/core/http";
import { describe, expect, it } from "vitest";
import { Refused, x402NoteBuyer, type NoteBuyer } from "../src/buyer.ts";
import type { Envelope, EnvelopeFacts } from "../src/envelope.ts";
import { writeNote } from "../src/note.ts";
import { sampleStatement } from "../../core/test/sample.ts";

// Synthetic: Kashf 0.0.5001, supplier 0.0.6200, testnet USDC 0.0.8001, fee payer 0.0.7001, and a
// key generated for the test run (never a real key).
const KEY = PrivateKey.generateECDSA().toStringRaw();
const ENV: Envelope = {
  network: "hedera:testnet",
  usdcTokenId: "0.0.8001",
  allowlist: ["0.0.6200"],
  maxPrice: "50000",
  maxPerDay: "2000000",
  minBalanceTinybar: "1000000000",
  noteMinBalance: "500000",
};
const FACTS: EnvelopeFacts = { spentToday: "0", hbarTinybar: "5000000000", usdc: "3000000" };
const URL = "https://supplier.test/v1";
const PAY_TX = "0.0.7001@1796500000.000000001";

const offer = (asset: string, amount: string) => ({
  scheme: "exact",
  network: "hedera:testnet",
  amount,
  asset,
  payTo: "0.0.6200",
  maxTimeoutSeconds: 300,
  extra: { feePayer: "0.0.7001" },
});

/** A supplier that asks for payment (HBAR and USDC offers), then answers with `content`. */
function supplier(content: string) {
  const seen: { paid: boolean; body: unknown }[] = [];
  const fetchFn = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const req = new Request(input, init);
    const paid = req.headers.has("PAYMENT-SIGNATURE");
    seen.push({ paid, body: await req.json() });
    if (!paid) {
      const header = encodePaymentRequiredHeader({
        x402Version: 2,
        resource: {
          url: `${URL}/chat/completions`,
          description: "chat",
          mimeType: "application/json",
        },
        accepts: [offer("0.0.0", "6679036"), offer("0.0.8001", "3000")],
      } as never);
      return new Response("{}", { status: 402, headers: { "PAYMENT-REQUIRED": header } });
    }
    const settled = encodePaymentResponseHeader({
      success: true,
      transaction: PAY_TX,
      network: "hedera:testnet",
      payer: "0.0.5001",
    } as never);
    return new Response(
      JSON.stringify({ model: "maker/model-1", choices: [{ message: { content } }] }),
      { status: 200, headers: { "PAYMENT-RESPONSE": settled, "content-type": "application/json" } },
    );
  };
  return { fetchFn: fetchFn, seen };
}

function buyer(content: string, paidKashf: boolean) {
  const s = supplier(content);
  const reserved: string[] = [];
  const b = x402NoteBuyer({
    url: URL,
    model: "maker/model-1",
    envelope: ENV,
    kashf: { accountId: "0.0.5001", key: { reveal: () => KEY } },
    spend: { facts: () => Promise.resolve(FACTS), reserve: (a) => void reserved.push(a) },
    customers: { hasPaidKashf: (a) => Promise.resolve(paidKashf && a === "0.0.6200") },
    fetch: s.fetchFn,
  });
  return { b, seen: s.seen, reserved };
}

const signal = () => AbortSignal.timeout(5000);

describe("x402NoteBuyer", () => {
  it("pays the USDC offer of an allowlisted supplier that never paid Kashf, once", async () => {
    const { b, seen, reserved } = buyer("A short note.", false);
    const r = await b([{ role: "user", content: "Facts" }], signal());
    expect(r.text).toBe("A short note.");
    expect(r.purchase).toEqual({
      tx: PAY_TX,
      amount: "3000",
      payTo: "0.0.6200",
      model: "maker/model-1",
    });
    expect(seen.map((x) => x.paid)).toEqual([false, true]);
    expect(seen[0]?.body).toMatchObject({ model: "maker/model-1", max_tokens: 200 });
    expect(reserved).toEqual(["3000"]);
  });

  it("refuses a supplier that has paid Kashf (ADR-003): nothing signed, nothing sent", async () => {
    const { b, seen, reserved } = buyer("A short note.", true);
    await expect(b([{ role: "user", content: "Facts" }], signal())).rejects.toThrow(Refused);
    await expect(b([{ role: "user", content: "Facts" }], signal())).rejects.toThrow(
      /Kashf never buys from a customer/,
    );
    expect(seen.every((x) => !x.paid)).toBe(true);
    expect(reserved).toEqual([]);
  });

  it("refuses when the envelope leaves no offer (the day's cap is spent)", async () => {
    const s = supplier("A short note.");
    const b = x402NoteBuyer({
      url: URL,
      model: "maker/model-1",
      envelope: ENV,
      kashf: { accountId: "0.0.5001", key: { reveal: () => KEY } },
      spend: {
        facts: () => Promise.resolve({ ...FACTS, spentToday: "2000000" }),
        reserve: () => undefined,
      },
      customers: { hasPaidKashf: () => Promise.resolve(false) },
      fetch: s.fetchFn,
    });
    await expect(b([{ role: "user", content: "Facts" }], signal())).rejects.toThrow(Refused);
    expect(s.seen.every((x) => !x.paid)).toBe(true);
  });
});

describe("writeNote", () => {
  const s = sampleStatement();
  const base = { usdcTokenId: "0.0.8001", template: "TEMPLATE NOTE" };

  it("uses the template when no supplier is configured", async () => {
    expect(await writeNote(s, base)).toEqual({
      note: "TEMPLATE NOTE",
      source: "template",
      reason: "no supplier configured",
    });
  });

  it("uses the bought note when the guard passes", async () => {
    const { b } = buyer(
      `External revenue was 0.1 USDC from ${s.customers.length} customers.`,
      false,
    );
    const r = await writeNote(s, { ...base, buyer: b });
    expect(r.source).toBe("inference");
    expect(r.note).toContain("0.1 USDC");
    expect(r.purchase?.tx).toBe(PAY_TX);
  });

  it("falls back to the template on an invented number, and still reports the purchase", async () => {
    const { b } = buyer("External revenue grew 40% this week.", false);
    const r = await writeNote(s, { ...base, buyer: b });
    expect(r).toMatchObject({
      note: "TEMPLATE NOTE",
      source: "template",
      reason: "guard: number not in the statement: 40",
    });
    expect(r.purchase?.tx).toBe(PAY_TX);
  });

  it("falls back to the template when the supplier is refused, fails or is too slow", async () => {
    const refused = await writeNote(s, { ...base, buyer: buyer("x", true).b });
    expect(refused).toMatchObject({
      source: "template",
      reason: expect.stringMatching(/customer/) as unknown,
    });
    const failing: NoteBuyer = () => Promise.reject(new Error("supplier down"));
    expect(await writeNote(s, { ...base, buyer: failing })).toMatchObject({
      reason: "supplier down",
    });
    const slow: NoteBuyer = (_m, sig) =>
      new Promise((_r, reject) =>
        sig.addEventListener("abort", () => reject(new Error("timed out"))),
      );
    expect(await writeNote(s, { ...base, buyer: slow, timeoutMs: 10 })).toMatchObject({
      source: "template",
      reason: "timed out",
    });
  });

  it("never changes the statement", async () => {
    const before = JSON.stringify(s);
    await writeNote(s, { ...base, buyer: buyer("Revenue 0.1 USDC.", false).b });
    expect(JSON.stringify(s)).toBe(before);
  });
});
