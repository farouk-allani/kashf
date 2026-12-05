// One pass of Kashf's own books (ARCHITECTURE: worker → buildStatement(Kashf's own account) →
// kashf-ledger ENTRY/DAILY). For every UTC day since KASHF was created that has no DAILY yet:
// gather the day's facts, build the statement, post an ENTRY for each line not yet on the ledger,
// then, once the day is closed, its DAILY. ENTRYs go first, so a pass that stops halfway is finished
// by the next one; nothing already on the ledger is posted again (idempotent by transaction and line).
import { buildStatement, statementHash, type StatementInputParams } from "@kashf/books";
import {
  PERIOD_END_MARGIN_SECONDS,
  encodeMessage,
  isoToConsensus,
  type HcsMessage,
  type Network,
} from "@kashf/core";
import type { Submit, TopicCap } from "@kashf/hcs";
import {
  UnknownAccount,
  accountInfo,
  gatherStatementInput,
  type HubCache,
  type MirrorClient,
} from "@kashf/mirror";
import { bookDays } from "./days.ts";
import type { LedgerState } from "./ledger.ts";
import { dailyFor, entryFor, keyOfLine } from "./messages.ts";

export type PassOptions = {
  client: MirrorClient;
  /** Shared across passes: hub answers only ever grow. */
  hubCache: HubCache;
  network: Network;
  /** KASHF: the account whose books these are, and the only payer the ledger trusts. */
  kashfAccount: string;
  ledgerTopic: string;
  usdcTokenId: string;
  params: StatementInputParams;
  /** Mirror requests per day's statement (MIRROR_REQUEST_BUDGET). */
  requestBudget: number;
  /** Kept across passes: the cursor into kashf-ledger. */
  ledger: LedgerState;
  /**
   * The ADR-007 daily HCS cap, counted on both Kashf topics (the API's ATTESTs included) and read
   * back before slots, so it holds across restarts and across the API and the worker (T2.10).
   */
  cap: Pick<TopicCap, "take">;
  submit: Submit;
  nowMs: number;
  log: (line: string) => void;
};

export type Posted = { t: HcsMessage["t"]; day: string; txId: string };

export type PassResult = {
  posted: Posted[];
  /** Days whose statement came back partial: nothing is posted for them until a full rebuild. */
  partialDays: string[];
  /** Days whose DAILY was already on the ledger. */
  skippedDays: number;
};

const consensusAt = (ms: number) => isoToConsensus(new Date(ms).toISOString());

export async function runPass(o: PassOptions): Promise<PassResult> {
  await o.ledger.refresh(o.client, o.ledgerTopic);

  const info = await accountInfo(o.client, o.kashfAccount);
  if (!info?.created_timestamp) throw new UnknownAccount(o.kashfAccount);
  const days = bookDays({
    createdAt: info.created_timestamp,
    coveredEnd: consensusAt(o.nowMs - PERIOD_END_MARGIN_SECONDS * 1000),
  });

  const result: PassResult = { posted: [], partialDays: [], skippedDays: 0 };
  const post = async (message: HcsMessage, day: string) => {
    const text = encodeMessage(message);
    await o.cap.take();
    const txId = await o.submit(o.ledgerTopic, text);
    result.posted.push({ t: message.t, day, txId });
  };

  for (const d of days) {
    if (d.closed && o.ledger.days.has(d.day)) {
      result.skippedDays++;
      continue;
    }
    const { input } = await gatherStatementInput({
      client: o.client,
      hubCache: o.hubCache,
      subject: o.kashfAccount,
      network: o.network,
      period: { from: d.from, to: d.to },
      asOf: d.to,
      params: o.params,
      requestBudget: o.requestBudget,
    });
    const statement = buildStatement(input);
    if (statement.partial) {
      // A partial statement may not rebuild to the same hash: post nothing, try again next pass.
      result.partialDays.push(d.day);
      o.log(`${d.day}: statement partial (${statement.partial.reason}); nothing posted`);
      continue;
    }
    for (const line of statement.lines) {
      // The fee of a ledger message is in the DAILY's costs; it gets no ENTRY of its own.
      if (o.ledger.ledgerTimestamps.has(line.ts)) continue;
      const key = keyOfLine(line);
      if (o.ledger.entries.has(key)) continue;
      await post(entryFor(line), d.day);
      o.ledger.entries.add(key);
    }
    if (d.closed) {
      await post(dailyFor(statement, statementHash(statement), o.usdcTokenId), d.day);
      o.ledger.days.add(d.day);
    }
  }
  return result;
}
