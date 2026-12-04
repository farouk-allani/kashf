// Kashf's own books, rebuilt here from public data: KASHF's statement from its creation to now (the
// same engine as every paid statement), and what Kashf has posted on kashf-ledger (ENTRY per line,
// DAILY per closed UTC day, POLICY on each change). Owner capital is shown, never counted as revenue.
import { buildStatement, statementHash, type StatementInputParams } from "@kashf/books";
import {
  PERIOD_END_MARGIN_SECONDS,
  isoToConsensus,
  type Daily,
  type Policy,
  type Statement,
} from "@kashf/core";
import {
  accountInfo,
  gatherStatementInput,
  readTopicMessages,
  type HubCache,
  type MirrorClient,
} from "@kashf/mirror";
import type { NetworkConfig } from "../config.ts";

export type LedgerSummary = {
  entries: number;
  /** Oldest first. */
  dailies: { daily: Daily; consensusTimestamp: string }[];
  policy: { policy: Policy; consensusTimestamp: string } | null;
  /** Messages that are not Kashf's own valid ENTRY, DAILY or POLICY. */
  invalid: number;
};

export type OwnBooks = {
  statement: Statement;
  hash: string;
  requests: number;
  ledger: LedgerSummary;
};

export async function readLedger(client: MirrorClient, net: NetworkConfig): Promise<LedgerSummary> {
  const read = await readTopicMessages(client, net.ledgerTopic);
  const out: LedgerSummary = { entries: 0, dailies: [], policy: null, invalid: 0 };
  for (const m of read.messages) {
    if (!m.decoded.ok || m.payer !== net.kashfAccount) {
      out.invalid++;
      continue;
    }
    const msg = m.decoded.message;
    switch (msg.t) {
      case "ENTRY":
        out.entries++;
        break;
      case "DAILY":
        out.dailies.push({ daily: msg, consensusTimestamp: m.consensusTimestamp });
        break;
      case "POLICY":
        out.policy = { policy: msg, consensusTimestamp: m.consensusTimestamp };
        break;
      case "ATTEST":
        out.invalid++;
        break;
    }
  }
  return out;
}

/** The end of a period that starts now: a margin behind the clock, so the mirror has caught up. */
export function periodEnd(nowMs: number): string {
  return isoToConsensus(new Date(nowMs - PERIOD_END_MARGIN_SECONDS * 1000).toISOString());
}

export async function readOwnBooks(o: {
  client: MirrorClient;
  hubCache: HubCache;
  net: NetworkConfig;
  params: StatementInputParams;
  requestBudget: number;
  nowMs: number;
}): Promise<OwnBooks> {
  const info = await accountInfo(o.client, o.net.kashfAccount);
  if (!info?.created_timestamp) throw new Error("Kashf's account was not found on the mirror node");
  const to = periodEnd(o.nowMs);
  const [{ input, requests }, ledger] = await Promise.all([
    gatherStatementInput({
      client: o.client,
      hubCache: o.hubCache,
      subject: o.net.kashfAccount,
      network: o.net.network,
      period: { from: info.created_timestamp, to },
      asOf: to,
      params: o.params,
      requestBudget: o.requestBudget,
    }),
    readLedger(o.client, o.net),
  ]);
  const statement = buildStatement(input);
  return { statement, hash: statementHash(statement), requests, ledger };
}
