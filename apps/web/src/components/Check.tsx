// Schedule 2: check an agent. Account → Kashf's latest ATTEST for it on HCS → the same facts from the
// mirror node → the statement rebuilt in this browser → hash compared → its columns. An ENS name goes
// through EntityCheck (find → verify → pay) first. Only attested accounts are shown (ADR-005): an
// account that never paid gets the sentence that says so.
import { hashscanAtTimestamp, hashscanTopic, hashscanTx, type Network } from "@kashf/core";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState, type FormEvent } from "react";
import type { NetworkConfig, WebConfig } from "../config.ts";
import { mirrorFor } from "../data/clients.ts";
import {
  EntityNotSupported,
  latestFor,
  readAttestations,
  statementParams,
  verifyAttestation,
  type AttestationList,
  type RebuildStep,
  type StoredAttest,
  type Verification,
} from "../data/rebuild.ts";
import { shortHash, showDate, showDateTime } from "../lib/format.ts";
import { parseTarget, quoteUrl } from "../lib/url.ts";
import { EntityCheck } from "./EntityCheck.tsx";
import { StatementView } from "./StatementView.tsx";
import { Amount, DoubleRule, ExtLink, Kicker, Notice, Schedule, Skeleton } from "./ui.tsx";

export function useAttestations(config: WebConfig, network: Network) {
  return useQuery({
    queryKey: ["attestations", network],
    queryFn: () => {
      const net = config.networks[network];
      if (!net) throw new Error(`${network} is not configured`);
      return readAttestations(mirrorFor(config, network).client, net);
    },
    staleTime: 30_000,
  });
}

/** Distinct attested accounts, newest statement first. */
function recentSubjects(list: AttestationList | undefined, n: number): StoredAttest[] {
  const seen = new Set<string>();
  const out: StoredAttest[] = [];
  for (const a of list?.all ?? []) {
    if (seen.has(a.message.subject)) continue;
    seen.add(a.message.subject);
    out.push(a);
    if (out.length === n) break;
  }
  return out;
}

export type Target = { account: string } | { name: string };

export function CheckForm({
  current,
  onCheck,
  attestations,
  demoName,
  ensOn,
}: {
  current: string | null;
  onCheck: (target: Target) => void;
  attestations: AttestationList | undefined;
  /** The labelled demo entity's ENS name, offered as an example. */
  demoName: string | null;
  ensOn: boolean;
}) {
  const [value, setValue] = useState(current ?? "");
  const [invalid, setInvalid] = useState(false);
  useEffect(() => setValue(current ?? ""), [current]);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const t = parseTarget(value);
    if (!t || ("name" in t && !ensOn)) {
      setInvalid(true);
      return;
    }
    setInvalid(false);
    onCheck(t);
  };
  const recent = recentSubjects(attestations, 3);
  return (
    <div className="mt-10">
      <form onSubmit={submit} className="max-w-xl">
        <label htmlFor="account" className="block">
          <Kicker className="text-paper">Check an agent</Kicker>
        </label>
        <div
          className={`mt-3 flex items-stretch rounded-full border bg-ink-2/80 p-1 backdrop-blur transition-colors focus-within:border-copper ${invalid ? "border-col-related" : "border-rule"}`}
        >
          <input
            id="account"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder={ensOn ? "0.0.x or an ENS name" : "Hedera account, 0.0.x"}
            spellCheck={false}
            autoComplete="off"
            autoCapitalize="none"
            className="min-w-0 flex-1 rounded-full bg-transparent py-2.5 pl-4 pr-2 font-mono text-[1rem] text-paper placeholder:text-faint focus:outline-none"
          />
          <button
            type="submit"
            className="rounded-full bg-paper px-6 font-medium text-ink transition-colors hover:bg-copper"
          >
            Check
          </button>
        </div>
        <p className={`mt-2 pl-4 text-[0.8rem] ${invalid ? "text-col-related" : "text-faint"}`}>
          {invalid
            ? ensOn
              ? "Enter a Hedera account ID (shard.realm.number) or an ENS name."
              : "Enter a Hedera account ID: shard.realm.number."
            : ensOn
              ? "A name is read live from ENS: find, verify, pay. Then its latest Kashf statement is rebuilt here."
              : "Rebuilds its latest Kashf statement in this browser and compares the hash."}
        </p>
      </form>
      {(recent.length > 0 || (ensOn && demoName)) && (
        <div className="mt-5 flex flex-wrap items-center gap-2 text-[0.8rem]">
          <span className="text-faint">Try:</span>
          {ensOn && demoName && (
            <button
              type="button"
              onClick={() => onCheck({ name: demoName })}
              className="rounded-full border border-copper/70 px-3 py-1 font-mono text-[0.75rem] text-paper transition-colors hover:border-copper hover:text-copper"
              title="demo entity (testnet + Sepolia)"
            >
              {demoName} <span className="text-faint">· demo entity</span>
            </button>
          )}
          {recent.map((a) => (
            <button
              key={a.message.subject}
              type="button"
              onClick={() => onCheck({ account: a.message.subject })}
              className="rounded-full border border-rule px-3 py-1 font-mono text-[0.75rem] text-muted transition-colors hover:border-copper hover:text-paper"
            >
              {a.message.subject}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

const STEPS: { key: "attest" | RebuildStep; label: string }[] = [
  { key: "attest", label: "Read Kashf's attestations on HCS" },
  { key: "facts", label: "Read the same facts from the mirror node" },
  { key: "rebuild", label: "Rebuild the statement here with the method it names" },
  { key: "hash", label: "Compare the hash" },
];

type CheckResult =
  | { kind: "none"; account: string }
  | { kind: "entity"; attest: StoredAttest; message: string }
  | { kind: "done"; v: Verification };

function useCheck(config: WebConfig, network: Network, account: string | null) {
  const [step, setStep] = useState<{ key: string; detail?: string }>({ key: "attest" });
  const attestations = useAttestations(config, network);
  const query = useQuery({
    queryKey: ["check", network, account],
    enabled: Boolean(account) && attestations.isSuccess,
    staleTime: 5 * 60_000,
    queryFn: async (): Promise<CheckResult> => {
      const net = config.networks[network];
      if (!net || !account || !attestations.data) throw new Error("nothing to check");
      setStep({ key: "attest" });
      const attest = latestFor(attestations.data, account);
      if (!attest) return { kind: "none", account };
      const { client, hubCache } = mirrorFor(config, network);
      try {
        const v = await verifyAttestation({
          client,
          hubCache,
          net,
          params: statementParams(config, net),
          requestBudget: config.mirror.requestBudget,
          attest,
          onStep: (key, detail) => setStep({ key, ...(detail ? { detail } : {}) }),
        });
        return { kind: "done", v };
      } catch (err) {
        if (err instanceof EntityNotSupported) {
          return { kind: "entity", attest, message: err.message };
        }
        throw err;
      }
    },
  });
  return { query, step, attestations };
}

export function CheckSection({
  config,
  net,
  account,
  name,
  onCheck,
  onNetwork,
}: {
  config: WebConfig;
  net: NetworkConfig;
  account: string | null;
  name: string | null;
  onCheck: (account: string) => void;
  onNetwork: (network: Network, name: string) => void;
}) {
  const { query, step, attestations } = useCheck(config, net.network, account);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (account || name) ref.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [account, name]);
  return (
    <section ref={ref} className="mx-auto max-w-[1240px] scroll-mt-20 px-6 pt-24 sm:px-8">
      <Schedule
        n={2}
        id="check"
        title="Check an agent"
        aside={
          <p className="font-mono text-[0.75rem] text-muted">
            <ExtLink href={hashscanTopic(net.network, net.attestTopic)}>kashf-attestations</ExtLink>
          </p>
        }
      />
      <div className="mt-10">
        {name ? (
          <EntityCheck
            config={config}
            net={net}
            name={name}
            attestations={{ data: attestations.data, error: attestations.error }}
            onNetwork={onNetwork}
          />
        ) : !account ? (
          <Idle
            attestations={attestations.data}
            pending={attestations.isPending}
            net={net}
            onCheck={onCheck}
          />
        ) : attestations.isError ? (
          <Notice title="Kashf's attestations could not be read right now.">
            {attestations.error.message}
          </Notice>
        ) : query.isError ? (
          <Notice title="The check stopped before the end.">{query.error.message}</Notice>
        ) : !query.data ? (
          <Progress account={account} step={step} />
        ) : query.data.kind === "none" ? (
          <NoStatement account={query.data.account} net={net} />
        ) : query.data.kind === "entity" ? (
          <Notice title="This statement covers an ENS entity.">{query.data.message}</Notice>
        ) : (
          <Result v={query.data.v} net={net} />
        )}
      </div>
    </section>
  );
}

function Idle({
  attestations,
  pending,
  net,
  onCheck,
}: {
  attestations: AttestationList | undefined;
  pending: boolean;
  net: NetworkConfig;
  onCheck: (a: string) => void;
}) {
  const recent = recentSubjects(attestations, 6);
  return (
    <div className="grid gap-12 lg:grid-cols-[1fr_1.4fr]">
      <ol className="space-y-5">
        {STEPS.map((s, i) => (
          <li key={s.key} className="flex gap-4">
            <span className="font-mono text-[0.8rem] text-copper">
              {String(i + 1).padStart(2, "0")}
            </span>
            <span className="text-paper/90">{s.label}</span>
          </li>
        ))}
        <li className="pt-2 text-[0.9rem] text-muted">
          Nothing here comes from Kashf's API: the attestation, the facts and the engine are public,
          so the same statement comes out anywhere it is rebuilt.
        </li>
      </ol>
      <div>
        <p className="border-b border-rule pb-3 font-mono text-[0.72rem] uppercase tracking-[0.16em] text-muted">
          Attested accounts on {net.network} · they paid for their own statement
        </p>
        {pending ? (
          <div className="mt-3 space-y-2">
            <Skeleton className="h-12" />
            <Skeleton className="h-12" />
          </div>
        ) : recent.length === 0 ? (
          <p className="py-5 text-muted">
            No paid statements on {net.network} yet. The first one appears here as soon as it is
            attested.
          </p>
        ) : (
          <ul>
            {recent.map((a) => (
              <li key={a.message.subject} className="border-b border-rule/60">
                <button
                  type="button"
                  onClick={() => onCheck(a.message.subject)}
                  className="grid w-full grid-cols-[1fr_auto] items-baseline gap-4 py-3.5 text-left transition-colors hover:text-copper sm:grid-cols-[11rem_1fr_auto]"
                >
                  <span className="font-mono text-[0.9rem]">{a.message.subject}</span>
                  <span className="hidden text-[0.85rem] text-muted sm:block">
                    {showDate(a.message.from)} → {showDate(a.message.to)} · {a.message.customers}{" "}
                    distinct customer{a.message.customers === 1 ? "" : "s"}
                  </span>
                  <span className="font-mono text-[0.75rem] text-faint">
                    #{a.sequence} · {shortHash(a.message.hash, 6, 4)} →
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function Progress({ account, step }: { account: string; step: { key: string; detail?: string } }) {
  const at = STEPS.findIndex((s) => s.key === step.key);
  return (
    <div className="max-w-2xl">
      <p className="font-mono text-[0.9rem] text-paper">{account}</p>
      <ol className="mt-6 space-y-4">
        {STEPS.map((s, i) => (
          <li key={s.key} className="flex items-baseline gap-4">
            <span
              className={`font-mono text-[0.8rem] ${i < at ? "text-paper" : i === at ? "text-copper" : "text-faint"}`}
            >
              {i < at ? "✓" : String(i + 1).padStart(2, "0")}
            </span>
            <span className={i <= at ? "text-paper" : "text-faint"}>
              {s.label}
              {i === at && <span className="ml-2 animate-pulse text-copper">…</span>}
            </span>
            {i === at - 1 && step.detail && (
              <span className="font-mono text-[0.75rem] text-faint">{step.detail}</span>
            )}
          </li>
        ))}
      </ol>
    </div>
  );
}

function NoStatement({ account, net }: { account: string; net: NetworkConfig }) {
  return (
    <div className="max-w-2xl">
      <p className="font-mono text-[0.9rem] text-muted">{account}</p>
      <p className="mt-4 type-display text-[2.4rem] leading-tight">
        No Kashf statement for this account.
      </p>
      <p className="mt-3 text-muted">
        Its owner can request one by paying from it. Kashf publishes nothing about an account that
        did not pay for its own statement.
      </p>
      {net.apiUrl && (
        <p className="mt-5 font-mono text-[0.8rem]">
          <ExtLink href={quoteUrl(net.apiUrl, account, net.network, Date.now())}>
            See the price of a statement
          </ExtLink>
        </p>
      )}
    </div>
  );
}

function groups(hash: string): string[] {
  return hash.match(/.{1,4}/g) ?? [];
}

export function Result({ v, net }: { v: Verification; net: NetworkConfig }) {
  const a = v.attest.message;
  const usdc = net.usdcTokenId;
  const published = groups(a.hash);
  const rebuilt = groups(v.hash);
  return (
    <div className="space-y-16">
      <div className="grid gap-10 lg:grid-cols-[1.05fr_1fr]">
        <div>
          <Kicker>
            {a.entity ? `${a.entity} · paid by ${a.subject}` : a.subject} · {showDate(a.from)} →{" "}
            {showDate(a.to)}
          </Kicker>
          <p className="mt-4 type-display text-[3.4rem] leading-[1.02]">
            {v.equal ? (
              <>
                Rebuilt here. <span className="marker">Same hash.</span>
              </>
            ) : (
              <>
                Rebuilt here. <span className="text-col-related">The hash differs.</span>
              </>
            )}
          </p>
          <p className="mt-4 max-w-lg text-muted">
            {v.equal
              ? `This browser read the same public facts (${v.requests} mirror requests), ran the same engine and got the exact statement Kashf attested.`
              : `Fields that differ from the attestation: ${v.drift.join(", ")}. The facts on the mirror node may have changed since, or the statement was partial.`}
          </p>
          <div className="mt-6 space-y-1.5 font-mono text-[0.78rem]">
            <p>
              <ExtLink href={hashscanAtTimestamp(net.network, v.attest.consensusTimestamp)}>
                ATTEST #{v.attest.sequence} on kashf-attestations,{" "}
                {showDateTime(v.attest.consensusTimestamp)}
              </ExtLink>
            </p>
            <p>
              <ExtLink href={hashscanTx(net.network, a.payTx)}>
                the x402 settlement that paid for it
              </ExtLink>
            </p>
          </div>
        </div>
        <div className="self-end border-t-2 border-paper pt-4 font-mono text-[0.85rem]">
          <HashRow
            label={`published · ATTEST #${v.attest.sequence}`}
            parts={published}
            other={rebuilt}
          />
          <HashRow label="rebuilt · this browser" parts={rebuilt} other={published} />
          <DoubleRule className="mt-4" />
          <p className={`mt-3 text-[0.8rem] ${v.equal ? "text-copper" : "text-col-related"}`}>
            {v.equal ? "✓ 64 of 64 characters equal" : `✗ differs: ${v.drift.join(", ")}`}
          </p>
        </div>
      </div>

      <dl className="grid gap-px overflow-hidden rounded-2xl border border-rule bg-rule sm:grid-cols-3">
        <Figure label="External revenue">
          {Object.keys(a.ext).length === 0 ? (
            <span>0</span>
          ) : (
            Object.entries(a.ext).map(([asset, amt]) => (
              <Amount
                key={asset}
                amount={amt}
                asset={asset}
                usdcTokenId={usdc}
                className="text-col-external"
              />
            ))
          )}
        </Figure>
        <Figure label="Distinct customers">
          <span>
            {a.customers}
            <span className="ml-2 font-sans text-[0.4em] text-muted">from {a.payers} payers</span>
          </span>
        </Figure>
        <Figure label="Related-party receipts">
          {Object.keys(a.rel).length === 0 ? (
            <span>0</span>
          ) : (
            Object.entries(a.rel).map(([asset, amt]) => (
              <Amount key={asset} amount={amt} asset={asset} usdcTokenId={usdc} />
            ))
          )}
        </Figure>
      </dl>

      {v.statement.partial && (
        <Notice title={`Partial statement: ${v.statement.partial.reason}`}>
          Not checked: {v.statement.partial.skipped.join("; ") || "see the statement"}.
        </Notice>
      )}

      <StatementView
        statement={v.statement}
        usdcTokenId={usdc}
        kashfAccount={net.kashfAccount}
        facilitators={net.facilitatorFeePayers}
      />
    </div>
  );
}

function HashRow({ label, parts, other }: { label: string; parts: string[]; other: string[] }) {
  return (
    <div className="mt-3">
      <p className="text-[0.68rem] uppercase tracking-[0.14em] text-faint">{label}</p>
      <p className="mt-1.5 flex flex-wrap gap-x-2 gap-y-1 leading-snug">
        {parts.map((p, i) => (
          <span key={i} className={p === other[i] ? "text-paper" : "text-col-related underline"}>
            {p}
          </span>
        ))}
      </p>
    </div>
  );
}

function Figure({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="bg-ink px-6 py-5">
      <dt className="text-[0.8rem] text-muted">{label}</dt>
      <dd className="mt-2 flex flex-col type-figure text-[2.6rem] leading-[1.05]">{children}</dd>
    </div>
  );
}
