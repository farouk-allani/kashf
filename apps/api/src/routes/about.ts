// GET / (free): what this Kashf is and how to use it, for anyone who opens the API's address.
// GET /healthz (free): the host's liveness check. Neither shows a balance, a key or a setting.
import type { Network } from "@kashf/core";
import type { Router } from "express";

export type About = {
  network: Network;
  webUrl: string;
  /** The x402 facilitator that settles this network's payments (its host is named). */
  facilitatorUrl: string;
};

export function aboutRoutes(router: Router, o: About): void {
  const example = "<your-account>";
  const facilitator = new URL(o.facilitatorUrl).host;
  router.get("/", (_req, res) => {
    res.json({
      name: "Kashf",
      about:
        "Kashf keeps an AI agent's books on Hedera and shows which revenue came from someone else.",
      network: o.network,
      pay:
        o.network === "mainnet"
          ? `USDC or HBAR on Hedera mainnet, over x402, settled by ${facilitator}`
          : `testnet USDC on Hedera testnet, over x402, settled by ${facilitator}`,
      page: o.webUrl,
      routes: [
        {
          route: `GET /v1/quote?account=${example}&from=2026-12-03T00:00:00Z&to=2026-12-05T00:00:00Z&network=${o.network}`,
          paid: false,
          what: "The account's transaction count in the period and the price of its statement.",
        },
        {
          route: "POST /v1/statement",
          paid: true,
          body: {
            account: example,
            from: "2026-12-03T00:00:00Z",
            to: "2026-12-05T00:00:00Z",
            network: o.network,
          },
          what:
            "Your own statement of account, with its hash on HCS. Pay from the account you name: " +
            "Kashf books only the account that pays for its own statement.",
        },
        {
          route: `GET /v1/attestations/${example}`,
          paid: false,
          what: "The statements Kashf attested on HCS for an account.",
        },
        {
          route: `GET /v1/badge/${example}.svg`,
          paid: false,
          what: "A README badge that links to the latest attestation.",
        },
      ],
    });
  });
  router.get("/healthz", (_req, res) => {
    res.json({ ok: true, network: o.network });
  });
}
