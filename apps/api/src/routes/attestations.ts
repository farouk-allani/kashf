// GET /v1/attestations/:account (free): the account's ATTEST messages from HCS, newest first, each
// with its HashScan link. Only accounts that paid for a statement have any (ADR-005).
import { AccountId, AttestationsResponse, hashscanAtTimestamp, type Network } from "@kashf/core";
import type { Router } from "express";
import type { AttestationIndex } from "../attestations.ts";
import { route, sendError } from "../http.ts";

export function attestationRoutes(
  router: Router,
  o: { index: AttestationIndex; network: Network },
): void {
  router.get(
    "/v1/attestations/:account",
    route(async (req, res) => {
      const account = AccountId.safeParse(req.params["account"]);
      if (!account.success) {
        return sendError(res, 400, "bad_request", "account: expected shard.realm.num");
      }
      await o.index.refresh();
      const body: AttestationsResponse = AttestationsResponse.parse({
        account: account.data,
        network: o.network,
        attestations: o.index.forAccount(account.data).map((a) => ({
          sequence: a.sequence,
          consensusTimestamp: a.consensusTimestamp,
          link: hashscanAtTimestamp(o.network, a.consensusTimestamp),
          message: a.message,
        })),
      });
      res.setHeader("Cache-Control", "public, max-age=30");
      res.json(body);
    }),
  );
}
