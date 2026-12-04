// GET /v1/badge/:account.svg (free): the account's latest ATTEST as a README badge, linking to it.
import { AccountId, hashscanAtTimestamp, type Network } from "@kashf/core";
import type { Router } from "express";
import type { AttestationIndex } from "../attestations.ts";
import { badgeSvg, badgeText } from "../badge.ts";
import { route, sendError } from "../http.ts";

export function badgeRoutes(
  router: Router,
  o: { index: AttestationIndex; network: Network; usdcTokenId: string },
): void {
  router.get(
    "/v1/badge/:account.svg",
    route(async (req, res) => {
      const account = AccountId.safeParse(req.params["account"]);
      if (!account.success) {
        return sendError(res, 400, "bad_request", "account: expected shard.realm.num");
      }
      await o.index.refresh();
      const latest = o.index.forAccount(account.data, 1)[0];
      const svg = badgeSvg({
        label: "Kashf",
        text: badgeText(latest?.message, o.usdcTokenId),
        link: latest ? hashscanAtTimestamp(o.network, latest.consensusTimestamp) : null,
      });
      res.setHeader("Content-Type", "image/svg+xml; charset=utf-8");
      res.setHeader("Cache-Control", "public, max-age=300");
      res.send(svg);
    }),
  );
}
