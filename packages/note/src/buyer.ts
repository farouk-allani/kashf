// Kashf buying one inference over x402 for a note (ADR-008 supplier, ADR-007 envelope, ADR-003).
// Every rule is checked twice: the 402's offers are filtered to the one the envelope allows, and the
// x402 client's last hook before signing re-checks the chosen offer and the supplier (allowlisted,
// never a customer). A refusal aborts before anything is signed. Never logs the key.
import { PrivateKey } from "@hiero-ledger/sdk";
import { x402Client } from "@x402/core/client";
import { decodePaymentResponseHeader, wrapFetchWithPayment } from "@x402/fetch";
import { createClientHederaSigner } from "@x402/hedera";
import { ExactHederaScheme } from "@x402/hedera/exact/client";
import {
  offerRefusal,
  pickOffer,
  type Envelope,
  type EnvelopeFacts,
  type Offer,
} from "./envelope.ts";
import type { ChatMessage } from "./prompt.ts";
import { supplierRefusal, type CustomerLedger } from "./supplier.ts";
import type { SpendReader } from "./spend.ts";

export type Purchase = { tx: string | null; amount: string; payTo: string; model: string };
export type Bought = { text: string; purchase: Purchase };
/** Buys one chat completion; throws (with the reason) when it cannot or may not. */
export type NoteBuyer = (messages: ChatMessage[], signal: AbortSignal) => Promise<Bought>;

export class Refused extends Error {}

type ChatReply = {
  model?: string;
  choices?: { message?: { content?: string | null } }[];
};

/** Kept to stay well under the supplier's flat price band and the guard's 80 words. */
const MAX_TOKENS = 200;

export function x402NoteBuyer(o: {
  url: string;
  model: string;
  envelope: Envelope;
  kashf: { accountId: string; key: { reveal(): string } };
  spend: Pick<SpendReader, "facts" | "reserve">;
  customers: Pick<CustomerLedger, "hasPaidKashf">;
  /** For tests: the transport under the x402 wrapper. */
  fetch?: typeof fetch;
}): NoteBuyer {
  const network = o.envelope.network as `${string}:${string}`;
  const signer = createClientHederaSigner(
    o.kashf.accountId,
    PrivateKey.fromStringECDSA(o.kashf.key.reveal()),
    { network },
  );
  return async (messages, signal) => {
    const facts: EnvelopeFacts = await o.spend.facts();
    let chosen: Offer | undefined;
    const client = new x402Client()
      .register(network, new ExactHederaScheme(signer))
      // The library's own cap, a third layer: our USDC only, at most MAX_INPUT_PRICE_USDC a call.
      .setSpendControls({
        allowedAssets: [
          { network, asset: o.envelope.usdcTokenId, maxAmountPerPayment: o.envelope.maxPrice },
        ],
      })
      .registerPolicy((_v, reqs) => {
        const pick = pickOffer(reqs, o.envelope, facts);
        return pick ? reqs.filter((r) => r === pick) : [];
      })
      .onBeforePaymentCreation(async ({ selectedRequirements: r }) => {
        const why =
          offerRefusal(r, o.envelope, facts) ??
          (await supplierRefusal(r.payTo, {
            allowlist: o.envelope.allowlist,
            customers: o.customers,
          }));
        if (why) return { abort: true, reason: why };
        chosen = r;
        o.spend.reserve(r.amount);
        return undefined;
      });
    const pay = wrapFetchWithPayment(o.fetch ?? fetch, client);
    let res: Response;
    try {
      res = await pay(`${o.url}/chat/completions`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          model: o.model,
          messages,
          max_tokens: MAX_TOKENS,
          temperature: 0.2,
        }),
        signal,
      });
    } catch (err) {
      const msg = (err as Error).message;
      throw chosen ? err : new Refused(msg);
    }
    if (!chosen) throw new Refused(`supplier answered ${res.status} without a payment`);
    const header = res.headers.get("PAYMENT-RESPONSE");
    const settled = header ? decodePaymentResponseHeader(header) : undefined;
    const purchase: Purchase = {
      tx: settled?.success ? (settled.transaction ?? null) : null,
      amount: chosen.amount,
      payTo: chosen.payTo,
      model: o.model,
    };
    if (!res.ok) throw Object.assign(new Error(`supplier answered ${res.status}`), { purchase });
    const reply = (await res.json()) as ChatReply;
    const text = reply.choices?.[0]?.message?.content?.trim() ?? "";
    return { text, purchase: { ...purchase, model: reply.model ?? o.model } };
  };
}
