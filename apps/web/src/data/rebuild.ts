// The page's own check, the same one `kashf verify` runs: read Kashf's ATTEST messages from HCS,
// gather the same facts from the mirror node, rebuild the statement with the same engine, and
// compare the hash. Nothing here trusts Kashf's API: every input is public.
import { buildStatement, statementHash, type StatementInputParams } from "@kashf/books";
import { attestFor, canonicalJSON, type Attest, type Statement } from "@kashf/core";
import {
  gatherStatementInput,
  readTopicMessages,
  type HubCache,
  type MirrorClient,
} from "@kashf/mirror";
import type { NetworkConfig, WebConfig } from "../config.ts";

export type StoredAttest = { sequence: number; consensusTimestamp: string; message: Attest };

export type AttestationList = {
  /** Newest first. */
  all: StoredAttest[];
  /** Messages on the topic that are not a valid ATTEST written by Kashf on this network. */
  invalid: number;
};

/** Every ATTEST Kashf wrote on this network; anyone else's message on the topic is ignored. */
export async function readAttestations(
  client: MirrorClient,
  net: NetworkConfig,
): Promise<AttestationList> {
  const read = await readTopicMessages(client, net.attestTopic);
  const all: StoredAttest[] = [];
  let invalid = 0;
  for (const m of read.messages) {
    const d = m.decoded;
    if (!d.ok || d.message.t !== "ATTEST" || m.payer !== net.kashfAccount) {
      invalid++;
      continue;
    }
    if (d.message.net !== net.network) {
      invalid++;
      continue;
    }
    all.push({
      sequence: m.sequence,
      consensusTimestamp: m.consensusTimestamp,
      message: d.message,
    });
  }
  all.sort((a, b) => b.sequence - a.sequence);
  return { all, invalid };
}

export function latestFor(list: AttestationList, account: string): StoredAttest | undefined {
  return list.all.find((a) => a.message.subject === account);
}

export function statementParams(config: WebConfig, net: NetworkConfig): StatementInputParams {
  return { ...config.params, facilitatorFeePayers: net.facilitatorFeePayers };
}

export type RebuildStep = "facts" | "rebuild" | "hash";

export type Verification = {
  attest: StoredAttest;
  statement: Statement;
  hash: string;
  equal: boolean;
  /** ATTEST fields whose rebuilt value differs (empty when the hash matches). */
  drift: string[];
  requests: number;
};

/** An entity ATTEST asked to be rebuilt without the perimeter its ENS name declares now. */
export class EntityNotSupported extends Error {
  constructor(entity: string) {
    super(
      `this statement covers the ENS entity ${entity}: check it by its name, so the accounts it ` +
        `declares are read first`,
    );
    this.name = "EntityNotSupported";
  }
}

const COMPARED = [
  "subject",
  "from",
  "to",
  "asOf",
  "ext",
  "rel",
  "cost",
  "customers",
  "payers",
] as const;

/** Which published fields the rebuilt statement does not reproduce. */
export function driftOf(published: Attest, rebuilt: Attest): string[] {
  const out = COMPARED.filter((k) => canonicalJSON(published[k]) !== canonicalJSON(rebuilt[k]));
  return published.hash === rebuilt.hash ? [...out] : ["hash", ...out];
}

export async function verifyAttestation(o: {
  client: MirrorClient;
  hubCache: HubCache;
  net: NetworkConfig;
  params: StatementInputParams;
  requestBudget: number;
  attest: StoredAttest;
  /**
   * An entity ATTEST only: the Hedera accounts its ENS name declares with valid consent now
   * (ADR-030). The ATTEST does not carry its perimeter, so a declaration changed since shows as
   * drift, never as a silent match.
   */
  declared?: string[];
  onStep?: (step: RebuildStep, detail?: string) => void;
}): Promise<Verification> {
  const a = o.attest.message;
  if (a.entity && !o.declared) throw new EntityNotSupported(a.entity);
  // The same perimeter the API gathers: the payer as subject, every other declared account.
  const others = [...new Set(o.declared ?? [])].filter((x) => x !== a.subject).sort();
  o.onStep?.("facts");
  const { input, requests } = await gatherStatementInput({
    client: o.client,
    hubCache: o.hubCache,
    subject: a.subject,
    network: a.net,
    period: { from: a.from, to: a.to },
    asOf: a.asOf,
    params: o.params,
    requestBudget: o.requestBudget,
    ...(a.entity
      ? {
          entity: a.entity,
          perimeter: [
            { account: a.subject, source: "subject" as const },
            ...others.map((account) => ({ account, source: "ensip28" as const })),
          ],
        }
      : {}),
  });
  o.onStep?.("rebuild", `${requests} mirror requests`);
  // The rules the statement was published with, not today's: a kashf-1 ATTEST stays checkable.
  const statement = buildStatement({ ...input, method: a.method });
  const hash = statementHash(statement);
  o.onStep?.("hash");
  const rebuilt = attestFor(statement, { hash, payTx: a.payTx, usdcTokenId: o.net.usdcTokenId });
  const drift = driftOf(a, rebuilt);
  return { attest: o.attest, statement, hash, equal: hash === a.hash, drift, requests };
}
