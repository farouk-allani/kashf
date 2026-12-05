// Check an agent by its ENS name, as the ENS brief reads: find → verify → pay (ADR-017). Every
// record is read live from Sepolia in this browser; the statement the `kashf` record speaks for is
// rebuilt here from Hedera's mirror node with the accounts the name declares now (ADR-030).
import { isoToConsensus, type Network } from "@kashf/core";
import { perimeterOf, type OwnedAccount } from "@kashf/ens";
import { useQuery } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import type { NetworkConfig, WebConfig } from "../config.ts";
import { mirrorFor } from "../data/clients.ts";
import {
  latestForEntity,
  lookupEntity,
  recordMatches,
  type AgentProfile,
  type EntityLookup,
  type PaymentOption,
} from "../data/ens.ts";
import { ensUnavailable, liveEnsDeps } from "../data/ens-live.ts";
import {
  statementParams,
  verifyAttestation,
  type AttestationList,
  type RebuildStep,
  type StoredAttest,
} from "../data/rebuild.ts";
import { showDate } from "../lib/format.ts";
import { Result } from "./Check.tsx";
import { ExtLink, Kicker, Notice, Skeleton } from "./ui.tsx";

/** The record's dates are ISO 8601; the page's date format reads consensus timestamps. */
function showIsoDate(iso: string): string {
  try {
    return showDate(isoToConsensus(iso));
  } catch {
    return iso;
  }
}

const NETWORK_NAME: Record<Network, string> = {
  mainnet: "Hedera mainnet",
  testnet: "Hedera testnet",
};

export function EntityCheck({
  config,
  net,
  name,
  attestations,
  onNetwork,
}: {
  config: WebConfig;
  net: NetworkConfig;
  name: string;
  attestations: { data: AttestationList | undefined; error: Error | null };
  onNetwork: (network: Network, name: string) => void;
}) {
  const unavailable = ensUnavailable(config, net);
  const lookup = useQuery({
    queryKey: ["ens", net.network, name],
    enabled: !unavailable,
    staleTime: 30_000,
    retry: 1,
    queryFn: () => lookupEntity(liveEnsDeps(config, net.network), name, config.ens!.kashfName),
  });
  if (unavailable) return <Notice title={unavailable} />;
  if (lookup.isError) {
    return (
      <Notice title={`${name} could not be read from ENS right now.`}>
        {lookup.error.message}
      </Notice>
    );
  }
  const demo = config.ens?.demoName === name;
  return (
    <div className="space-y-14">
      <div className="flex flex-wrap items-baseline gap-x-5 gap-y-2">
        <p className="type-display text-[3rem] leading-none">{name}</p>
        {demo && (
          <span className="rounded-full border border-copper px-3 py-1 font-mono text-[0.8rem] text-copper">
            demo entity (testnet + Sepolia)
          </span>
        )}
        <span className="font-mono text-[0.8rem] text-muted">read live from Sepolia ENS</span>
      </div>
      {!lookup.data ? (
        <div className="grid gap-6 lg:grid-cols-3">
          <Skeleton className="h-64" />
          <Skeleton className="h-64" />
          <Skeleton className="h-64" />
        </div>
      ) : (
        <Found
          config={config}
          net={net}
          l={lookup.data}
          attestations={attestations}
          onNetwork={onNetwork}
        />
      )}
    </div>
  );
}

function Found({
  config,
  net,
  l,
  attestations,
  onNetwork,
}: {
  config: WebConfig;
  net: NetworkConfig;
  l: EntityLookup;
  attestations: { data: AttestationList | undefined; error: Error | null };
  onNetwork: (network: Network, name: string) => void;
}) {
  const declared = perimeterOf(l.entity);
  const attest = attestations.data
    ? latestForEntity(attestations.data.all, l.entity.name)
    : undefined;
  const others = (Object.keys(config.networks) as Network[]).filter((n) => n !== net.network);
  return (
    <>
      <ol className="grid gap-px overflow-hidden rounded-2xl border border-rule bg-rule lg:grid-cols-3">
        <Stage n={1} title="Find" spec="draft ENSIP-26">
          <FindStage profile={l.profile} />
        </Stage>
        <Stage n={2} title="Verify" spec="draft ENSIP-28">
          <VerifyStage l={l} net={net} attest={attest} />
        </Stage>
        <Stage n={3} title="Pay" spec="draft ENSIP-31">
          <PayStage l={l} config={config} />
        </Stage>
      </ol>

      {!l.profile.exists ? (
        <Notice title={`${l.entity.name} has no resolver on Sepolia ENS.`}>
          The name declares nothing, so there is nothing to check.
        </Notice>
      ) : l.entity.accounts.length === 0 ? (
        <Notice title={`${l.entity.name} lists no account on ${NETWORK_NAME[net.network]}.`}>
          ENSIP-28 lists accounts per chain (chain {net.evmChainId}).{" "}
          {others.map((n) => (
            <button
              key={n}
              type="button"
              onClick={() => onNetwork(n, l.entity.name)}
              className="ml-1 underline decoration-faint underline-offset-4 hover:text-copper"
            >
              Check it on {NETWORK_NAME[n]}
            </button>
          ))}
        </Notice>
      ) : attestations.error ? (
        <Notice title="Kashf's attestations could not be read right now.">
          {attestations.error.message}
        </Notice>
      ) : !attestations.data ? (
        <Skeleton className="h-40" />
      ) : !attest ? (
        <Notice title={`No Kashf statement for ${l.entity.name} on ${net.network} yet.`}>
          One of its declared accounts can request one by paying from it. Kashf publishes nothing
          about an entity whose own account did not pay.
        </Notice>
      ) : (
        <Rebuild config={config} net={net} attest={attest} declared={declared} />
      )}
    </>
  );
}

function Stage({
  n,
  title,
  spec,
  children,
}: {
  n: number;
  title: string;
  spec: string;
  children: ReactNode;
}) {
  return (
    <li className="flex flex-col bg-ink px-6 py-6">
      <div className="flex items-baseline justify-between gap-3 border-b border-rule pb-3">
        <p className="flex items-baseline gap-3">
          <span className="font-mono text-[0.85rem] text-copper">0{n}</span>
          <span className="type-display text-[2rem] leading-none">{title}</span>
        </p>
        <span className="font-mono text-[0.72rem] text-faint">{spec}</span>
      </div>
      <div className="mt-4 space-y-4 text-[1rem]">{children}</div>
    </li>
  );
}

function Check({ ok, children }: { ok: boolean | null; children: ReactNode }) {
  return (
    <p className="flex gap-3">
      <span
        className={`font-mono ${ok === true ? "text-copper" : ok === false ? "text-col-related" : "text-faint"}`}
        aria-label={ok === true ? "yes" : ok === false ? "no" : "unknown"}
      >
        {ok === true ? "✓" : ok === false ? "✗" : "·"}
      </span>
      <span className="min-w-0">{children}</span>
    </p>
  );
}

function FindStage({ profile }: { profile: AgentProfile }) {
  if (!profile.exists) return <p className="text-muted">No resolver: nothing to find.</p>;
  return (
    <>
      <div>
        <p className="text-[1.15rem] font-medium">{profile.alias ?? profile.name}</p>
        {profile.description && <p className="mt-1 text-muted">{profile.description}</p>}
      </div>
      {profile.endpoints.length === 0 ? (
        <Check ok={null}>
          <span className="text-muted">No agent-endpoint record.</span>
        </Check>
      ) : (
        profile.endpoints.map((e) => (
          <Check key={e.protocol} ok={true}>
            <span className="font-mono text-[0.85rem] text-muted">{e.protocol}</span>{" "}
            <span className="break-all font-mono text-[0.85rem]">{e.url}</span>
          </Check>
        ))
      )}
    </>
  );
}

function AccountRow({ a, net }: { a: OwnedAccount; net: NetworkConfig }) {
  return (
    <Check ok={a.verified}>
      <span className="font-mono text-[0.95rem]">{a.hederaId ?? `${a.evm.slice(0, 10)}…`}</span>{" "}
      <span className={a.verified ? "text-muted" : "text-col-related"}>
        {a.verified ? "consent verified" : a.reason}
      </span>
      <span className="sr-only"> on {net.network}</span>
    </Check>
  );
}

function VerifyStage({
  l,
  net,
  attest,
}: {
  l: EntityLookup;
  net: NetworkConfig;
  attest: StoredAttest | undefined;
}) {
  const e = l.entity;
  if (!l.profile.exists) return <p className="text-muted">Nothing declared.</p>;
  return (
    <>
      <div className="space-y-2">
        <p className="text-[0.85rem] text-muted">
          Accounts it lists on {NETWORK_NAME[net.network]}, each signed by its own key:
        </p>
        {e.accounts.length === 0 ? (
          <Check ok={null}>
            <span className="text-muted">none listed</span>
          </Check>
        ) : (
          e.accounts.map((a) => <AccountRow key={a.evm} a={a} net={net} />)
        )}
      </div>
      <div className="space-y-2 border-t border-rule pt-3">
        <Check ok={e.kashfGrant}>
          {e.kashfGrant === false
            ? "Kashf may not write its record here"
            : "Kashf may write one text record, nothing else"}
        </Check>
        {l.record ? (
          <Check
            ok={!l.recordCurrent ? false : !attest || recordMatches(l.record, attest) ? true : null}
          >
            <span>
              <span className="font-mono text-[0.85rem]">kashf</span> record:{" "}
              {showIsoDate(l.record.from)} → {showIsoDate(l.record.to)}, external {l.record.ext},{" "}
              {l.record.customers} distinct customer{l.record.customers === 1 ? "" : "s"}
            </span>
            <span className="block text-[0.85rem] text-muted">
              {!l.recordCurrent
                ? "past its date: ask for a newer statement"
                : attest && recordMatches(l.record, attest)
                  ? `speaks for ATTEST #${attest.sequence}, rebuilt below`
                  : attest
                    ? `speaks for an earlier statement; the newest, ATTEST #${attest.sequence}, is rebuilt below`
                    : "points to a statement on another network"}{" "}
              · <ExtLink href={l.record.attest}>its ATTEST</ExtLink>
            </span>
          </Check>
        ) : (
          <Check ok={null}>
            <span className="text-muted">
              {l.recordUnreadable ? "a kashf record this page cannot read" : "no kashf record yet"}
            </span>
          </Check>
        )}
      </div>
    </>
  );
}

function paymentLabel(p: PaymentOption, config: WebConfig): string {
  const net = p.network ? config.networks[p.network] : undefined;
  const where = p.network ? NETWORK_NAME[p.network] : `chain ${p.chainId ?? "?"}`;
  if (p.token === null) return `${p.network ? "HBAR" : "native asset"} on ${where}`;
  if (net && p.token === net.usdcTokenId) return `USDC (${p.token}) on ${where}`;
  return `${p.token} on ${where}`;
}

function Preference({ profile, config }: { profile: AgentProfile; config: WebConfig }) {
  if (profile.payment === "malformed") {
    return <Check ok={false}>a malformed payment-preference, ignored as a whole</Check>;
  }
  if (!profile.payment?.length) {
    return (
      <Check ok={null}>
        <span className="text-muted">No payment-preference record.</span>
      </Check>
    );
  }
  return (
    <>
      {profile.payment.map((p, i) => (
        <Check key={i} ok={true}>
          <span className="font-mono text-[0.75rem] text-faint">{i + 1}.</span>{" "}
          {paymentLabel(p, config)}
        </Check>
      ))}
    </>
  );
}

function PayStage({ l, config }: { l: EntityLookup; config: WebConfig }) {
  const x402 = l.kashf.endpoints.find((e) => e.protocol === "x402");
  return (
    <>
      <div className="space-y-2">
        <p className="text-[0.85rem] text-muted">How {l.entity.name} asks to be paid:</p>
        <Preference profile={l.profile} config={config} />
      </div>
      <div className="space-y-2 border-t border-rule pt-3">
        <p className="text-[0.85rem] text-muted">
          A newer statement, found the same way at{" "}
          <span className="font-mono text-paper">{l.kashf.name}</span>:
        </p>
        {x402 ? (
          <Check ok={true}>
            <span className="font-mono text-[0.85rem] text-muted">x402</span>{" "}
            <span className="break-all font-mono text-[0.85rem]">{x402.url}</span>
          </Check>
        ) : (
          <Check ok={null}>
            <span className="text-muted">no x402 endpoint listed</span>
          </Check>
        )}
        <Preference profile={l.kashf} config={config} />
      </div>
    </>
  );
}

const STEPS: { key: RebuildStep; label: string }[] = [
  { key: "facts", label: "Read the facts of every declared account from the mirror node" },
  { key: "rebuild", label: "Rebuild the consolidated statement here" },
  { key: "hash", label: "Compare the hash" },
];

function Rebuild({
  config,
  net,
  attest,
  declared,
}: {
  config: WebConfig;
  net: NetworkConfig;
  attest: StoredAttest;
  declared: string[];
}) {
  const [step, setStep] = useState<{ key: RebuildStep; detail?: string }>({ key: "facts" });
  const q = useQuery({
    queryKey: ["entity-check", net.network, attest.sequence, declared.join(",")],
    staleTime: 5 * 60_000,
    queryFn: () => {
      const { client, hubCache } = mirrorFor(config, net.network);
      return verifyAttestation({
        client,
        hubCache,
        net,
        params: statementParams(config, net),
        requestBudget: config.mirror.requestBudget,
        attest,
        declared,
        onStep: (key, detail) => setStep({ key, ...(detail ? { detail } : {}) }),
      });
    },
  });
  if (q.isError) {
    return <Notice title="The check stopped before the end.">{q.error.message}</Notice>;
  }
  if (!q.data) {
    const at = STEPS.findIndex((s) => s.key === step.key);
    return (
      <ol className="max-w-2xl space-y-4">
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
          </li>
        ))}
      </ol>
    );
  }
  return (
    <div className="space-y-6">
      <Kicker>
        Rebuilt with the {declared.length} account{declared.length === 1 ? "" : "s"} the name
        declares now
      </Kicker>
      <Result v={q.data} net={net} />
    </div>
  );
}
