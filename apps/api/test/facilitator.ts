// A stand-in x402 facilitator (verify / settle / supported) and a buyer using the real x402 client,
// so the tests run the true protocol with no network. IDs are made up.
import { bazaarResourceServerExtension } from "@x402/extensions/bazaar";
import { PrivateKey } from "@hiero-ledger/sdk";
import { x402Client } from "@x402/core/client";
import { HTTPFacilitatorClient, x402ResourceServer } from "@x402/core/server";
import type {
  PaymentPayload,
  PaymentRequirements,
  SettleResponse,
  SupportedResponse,
  VerifyResponse,
} from "@x402/core/types";
import { wrapFetchWithPayment } from "@x402/fetch";
import { createClientHederaSigner, inspectHederaTransaction } from "@x402/hedera";
import { ExactHederaScheme as ClientScheme } from "@x402/hedera/exact/client";
import { ExactHederaScheme as ServerScheme } from "@x402/hedera/exact/server";
import { FEE_PAYER } from "./hedera-tx.ts";

export const NET = "hedera:testnet";

export class StandInFacilitator extends HTTPFacilitatorClient {
  verifyAnswer: Partial<VerifyResponse> = {};
  settleAnswer: Partial<SettleResponse> = {};
  readonly verified: PaymentPayload[] = [];
  readonly settled: { payload: PaymentPayload; requirements: PaymentRequirements }[] = [];

  constructor() {
    super({ url: "https://facilitator.test" });
  }

  override getSupported(): Promise<SupportedResponse> {
    return Promise.resolve({
      kinds: [{ x402Version: 2, scheme: "exact", network: NET, extra: { feePayer: FEE_PAYER } }],
      extensions: [],
      signers: {},
    });
  }

  override verify(payload: PaymentPayload): Promise<VerifyResponse> {
    this.verified.push(payload);
    return Promise.resolve({ isValid: true, ...this.verifyAnswer });
  }

  override settle(
    payload: PaymentPayload,
    requirements: PaymentRequirements,
  ): Promise<SettleResponse> {
    this.settled.push({ payload, requirements });
    const tx = inspectHederaTransaction(String(payload.payload["transaction"]));
    return Promise.resolve({
      success: true,
      transaction: tx.transactionId,
      network: NET,
      ...this.settleAnswer,
    });
  }
}

export function resourceServer(f: StandInFacilitator): x402ResourceServer {
  return new x402ResourceServer(f)
    .register(NET, new ServerScheme())
    .registerExtension(bazaarResourceServerExtension);
}

/** fetch that pays from `account` with a throwaway key (the stand-in facilitator checks nothing). */
export function payingFetch(account: string, asset?: string): typeof fetch {
  const signer = createClientHederaSigner(account, PrivateKey.generateECDSA(), { network: NET });
  // The test token is not a default asset; the stand-in charges nothing.
  const client = new x402Client()
    .register(NET, new ClientScheme(signer))
    .setSpendControls({ allowedAssets: true });
  if (asset) client.registerPolicy((_v, reqs) => reqs.filter((r) => r.asset === asset));
  return wrapFetchWithPayment(fetch, client);
}
