// Schedule 1: Kashf's own books. The hero card shows the totals that matter (external revenue first,
// owner capital disclosed apart); the schedule shows the full statement and the ledger topic.
import {
  hashscanAtTimestamp,
  hashscanTopic,
  type AssetTotals,
  type Network,
  type Statement,
} from "@kashf/core";
import { useQuery } from "@tanstack/react-query";
import type { NetworkConfig, WebConfig } from "../config.ts";
import { mirrorFor } from "../data/clients.ts";
import { readOwnBooks, type OwnBooks } from "../data/own-books.ts";
import { statementParams } from "../data/rebuild.ts";
import { shortHash, showDate } from "../lib/format.ts";
import { StatementView, orderedAssets } from "./StatementView.tsx";
import { Amount, ExtLink, Kicker, LiveDot, Notice, Schedule, Skeleton } from "./ui.tsx";

export function useOwnBooks(config: WebConfig, network: Network) {
  return useQuery({
    queryKey: ["own-books", network],
    queryFn: () => {
      const net = config.networks[network];
      if (!net) throw new Error(`${network} is not configured`);
      const { client, hubCache } = mirrorFor(config, network);
      return readOwnBooks({
        client,
        hubCache,
        net,
        params: statementParams(config, net),
        requestBudget: config.mirror.requestBudget,
        nowMs: Date.now(),
      });
    },
    staleTime: 5 * 60_000,
  });
}

type Query = ReturnType<typeof useOwnBooks>;

/** Sum of one field per asset, assets in display order, zeros kept only if all are zero. */
function figures(s: Statement, field: keyof AssetTotals, usdc: string) {
  const assets = orderedAssets(s.totals, usdc);
  const nonZero = assets.filter((a) => (s.totals[a] as AssetTotals)[field] !== "0");
  const list = nonZero.length > 0 ? nonZero : assets.slice(0, 1);
  return list.map((a) => ({ asset: a, amount: (s.totals[a] as AssetTotals)[field] }));
}

export function BooksCard({ query, net }: { query: Query; net: NetworkConfig }) {
  return (
    <div className="border-t-2 border-paper pt-4">
      <div className="flex items-center justify-between">
        <Kicker className="text-paper">Kashf's own books</Kicker>
        <LiveDot label={`live · ${net.network}`} />
      </div>
      {query.isPending ? (
        <CardSkeleton />
      ) : query.isError ? (
        <div className="mt-8">
          <Notice title="The mirror node did not answer.">
            {String(query.error.message)}. Kashf's books are public; try again in a moment.
          </Notice>
        </div>
      ) : (
        <CardBody books={query.data} net={net} />
      )}
    </div>
  );
}

function CardSkeleton() {
  return (
    <div className="mt-6 space-y-5" aria-label="Reading Kashf's books from the mirror node">
      <Skeleton className="h-4 w-40" />
      <Skeleton className="h-20 w-72" />
      <div className="grid grid-cols-2 gap-6 pt-6">
        <Skeleton className="h-12" />
        <Skeleton className="h-12" />
        <Skeleton className="h-12" />
        <Skeleton className="h-12" />
      </div>
      <p className="font-mono text-[0.75rem] text-faint">
        Reading the mirror node and rebuilding in this browser…
      </p>
    </div>
  );
}

function CardBody({ books, net }: { books: OwnBooks; net: NetworkConfig }) {
  const s = books.statement;
  const usdc = net.usdcTokenId;
  const ext = figures(s, "external", usdc);
  const customers = s.customers.length;
  return (
    <div>
      <p className="mt-6 text-[0.95rem] text-muted">External revenue since launch</p>
      <div className="mt-1 flex flex-wrap items-baseline gap-x-6">
        {ext.map((f) => (
          <Amount
            key={f.asset}
            amount={f.amount}
            asset={f.asset}
            usdcTokenId={usdc}
            className="type-figure text-[5.2rem] leading-[0.95] tracking-[-0.02em]"
          />
        ))}
      </div>
      <p className="mt-2 text-[0.95rem] text-muted">
        from{" "}
        <span className="text-paper">
          {customers} distinct customer{customers === 1 ? "" : "s"}
        </span>{" "}
        · since {showDate(s.period.from)}
      </p>

      <dl className="mt-7 grid grid-cols-2 border-t border-rule">
        <Cell label="Costs">
          {figures(s, "costs", usdc).map((f) => (
            <Amount key={f.asset} amount={f.amount} asset={f.asset} usdcTokenId={usdc} />
          ))}
        </Cell>
        <Cell label="Net" right>
          {figures(s, "net", usdc).map((f) => (
            <Amount key={f.asset} amount={f.amount} asset={f.asset} usdcTokenId={usdc} />
          ))}
        </Cell>
        <Cell label="Owner capital · disclosed, not revenue">
          {figures(s, "ownerIn", usdc).map((f) => (
            <Amount key={f.asset} amount={f.amount} asset={f.asset} usdcTokenId={usdc} />
          ))}
        </Cell>
        <Cell label="kashf-ledger" right>
          <span>
            {books.ledger.entries}
            <span className="ml-1.5 font-sans text-[0.42em] tracking-[0.06em] text-muted">
              ENTRY
            </span>
          </span>
          <span>
            {books.ledger.dailies.length}
            <span className="ml-1.5 font-sans text-[0.42em] tracking-[0.06em] text-muted">
              DAILY
            </span>
          </span>
        </Cell>
      </dl>
      <p className="mt-4 font-mono text-[0.72rem] leading-relaxed text-faint">
        Rebuilt in this browser from the mirror node · {books.requests} requests · hash{" "}
        <span className="text-muted" title={books.hash}>
          {shortHash(books.hash)}
        </span>
      </p>
    </div>
  );
}

function Cell({
  label,
  right,
  children,
}: {
  label: string;
  right?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className={`border-b border-rule py-4 ${right ? "border-l pl-5" : "pr-5"}`}>
      <dt className="text-[0.78rem] text-muted">{label}</dt>
      <dd className="mt-1.5 flex flex-col type-figure text-[2rem] leading-[1.05]">{children}</dd>
    </div>
  );
}

export function OwnBooksSection({ query, net }: { query: Query; net: NetworkConfig }) {
  return (
    <section className="mx-auto max-w-[1240px] px-6 pt-8 sm:px-8">
      <Schedule
        n={1}
        id="books"
        title="Kashf's own books"
        aside={
          <p className="font-mono text-[0.75rem] text-muted">
            <ExtLink href={hashscanTopic(net.network, net.ledgerTopic)}>kashf-ledger</ExtLink>
          </p>
        }
      />
      <p className="mt-5 max-w-3xl text-muted">
        Kashf books itself with the method it sells: every receipt, payment and network fee of its
        own account since it was created, in columns. Owner capital is shown and never counted as
        revenue. Test payments from Kashf's owner land in the owner or related column.
      </p>
      <div className="mt-12">
        {query.isPending ? (
          <div className="space-y-3">
            {Array.from({ length: 6 }, (_, i) => (
              <Skeleton key={i} className="h-14" />
            ))}
          </div>
        ) : query.isError ? (
          <Notice title="Kashf's books could not be read right now.">{query.error.message}</Notice>
        ) : (
          <>
            <StatementView
              statement={query.data.statement}
              usdcTokenId={net.usdcTokenId}
              kashfAccount={net.kashfAccount}
              facilitators={net.facilitatorFeePayers}
            />
            <LedgerNote books={query.data} net={net} />
          </>
        )}
      </div>
    </section>
  );
}

function LedgerNote({ books, net }: { books: OwnBooks; net: NetworkConfig }) {
  const last = books.ledger.dailies.at(-1);
  const policy = books.ledger.policy;
  return (
    <div className="mt-14 grid gap-px overflow-hidden rounded-2xl border border-rule bg-rule md:grid-cols-3">
      <Fact label="ENTRY messages" value={String(books.ledger.entries)}>
        one per line of Kashf's books, on HCS
      </Fact>
      <Fact label="Latest DAILY" value={last ? last.daily.day : "none yet"}>
        {last ? (
          <ExtLink href={hashscanAtTimestamp(net.network, last.consensusTimestamp)}>
            hash {shortHash(last.daily.hash, 8, 4)}
          </ExtLink>
        ) : (
          "posted after each closed UTC day"
        )}
      </Fact>
      <Fact label="Policy" value={policy ? policy.policy.state : "—"}>
        {policy ? policy.policy.reason : "the adaptive policy posts its state here when it changes"}
      </Fact>
    </div>
  );
}

function Fact({
  label,
  value,
  children,
}: {
  label: string;
  value: string;
  children: React.ReactNode;
}) {
  return (
    <div className="bg-ink px-6 py-5">
      <p className="font-mono text-[0.7rem] uppercase tracking-[0.14em] text-faint">{label}</p>
      <p className="mt-2 type-figure text-[2rem] leading-none">{value}</p>
      <p className="mt-2 text-[0.82rem] text-muted">{children}</p>
    </div>
  );
}
