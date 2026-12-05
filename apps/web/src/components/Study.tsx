// Schedule 3: the Hedera x402 study (aggregate only) and Schedule 4: verify it yourself.
import { METHOD } from "@kashf/core";
import type { NetworkConfig } from "../config.ts";
import { STUDY } from "../data/study.ts";
import { Kicker, Schedule } from "./ui.tsx";

export function StudySection() {
  const s = STUDY;
  return (
    <section className="mx-auto max-w-[1240px] px-6 pt-28 sm:px-8">
      <Schedule
        n={3}
        id="study"
        title="The Hedera x402 study"
        aside={<p className="font-mono text-[0.75rem] text-muted">run of {s.run}</p>}
      />
      <p className="mt-5 max-w-3xl text-muted">
        Every x402 payment settled through {s.scope} from {s.window}: {s.payments} payments to{" "}
        {s.sellers} sellers. Aggregate numbers only; no account is named.
      </p>

      <div className="mt-12 grid gap-px overflow-hidden rounded-2xl border border-rule bg-rule lg:grid-cols-3">
        <Stat
          value={
            <>
              {s.familyShare.linked}
              <span className="text-faint"> of </span>
              {s.familyShare.of}
            </>
          }
          label="Blocky402 payments with an identifiable buyer came from the seller's own family of accounts"
          note="created by the seller, a sibling, or a shared ancestor within 3 hops (hubs left out)"
        />
        <Stat
          value={<span className="text-col-external">{s.noLinkEver.replace("about ", "")}</span>}
          label="Every payment with no family link, ever, added up"
          note="the external revenue of every seller in the window, together"
        />
        <Stat
          value={
            <>
              {s.oneBuyer.payments}
              <span className="text-faint"> of </span>
              {s.oneBuyer.of}
            </>
          }
          label="of those no-link payments were one buyer paying one seller"
          note="one buyer counts as one distinct customer"
        />
      </div>

      <FamilyDiagram />

      <p className="mt-6 max-w-3xl text-[0.82rem] text-faint">
        {s.caveat} Industry context: Artemis estimated in Dec 2025 that about 48% of x402
        transactions and 81% of x402 volume were not outside demand. No link found within 3 hops is
        not proof of independence.
      </p>
    </section>
  );
}

function Stat({ value, label, note }: { value: React.ReactNode; label: string; note: string }) {
  return (
    <div className="bg-ink px-7 py-8">
      <p className="type-figure text-[4.2rem] leading-none tracking-[-0.02em]">{value}</p>
      <p className="mt-5 text-[1rem] leading-snug text-paper/90">{label}</p>
      <p className="mt-2 text-[0.8rem] text-faint">{note}</p>
    </div>
  );
}

/** How a payment lands in a column: a family link (related) or no link found (external). */
function FamilyDiagram() {
  const node = "fill-ink stroke-[#5f5d58]";
  return (
    <figure className="mt-14 rounded-2xl border border-rule px-4 py-10 sm:px-10">
      <svg
        viewBox="0 0 960 300"
        className="mx-auto w-full max-w-4xl"
        role="img"
        aria-label="Left: a creator account created both the seller and the buyer, so the buyer's payment is a related-party receipt. Right: a buyer with no link found within 3 hops, so its payment is external revenue."
      >
        <defs>
          <marker
            id="arrow"
            viewBox="0 0 10 10"
            refX="9"
            refY="5"
            markerWidth="7"
            markerHeight="7"
            orient="auto"
          >
            <path d="M0 0 L10 5 L0 10 z" fill="#5f5d58" />
          </marker>
          <marker
            id="arrow-c"
            viewBox="0 0 10 10"
            refX="9"
            refY="5"
            markerWidth="7"
            markerHeight="7"
            orient="auto"
          >
            <path d="M0 0 L10 5 L0 10 z" fill="#c98d62" />
          </marker>
          <marker
            id="arrow-e"
            viewBox="0 0 10 10"
            refX="9"
            refY="5"
            markerWidth="7"
            markerHeight="7"
            orient="auto"
          >
            <path d="M0 0 L10 5 L0 10 z" fill="#e7c79b" />
          </marker>
        </defs>
        <g fontFamily="JetBrains Mono Variable, monospace" fontSize="13" fill="#9b9890">
          {/* left: one family */}
          <text x="230" y="22" textAnchor="middle" fill="#ecebe6" fontSize="12" letterSpacing="2">
            ONE FAMILY
          </text>
          <rect x="160" y="44" width="140" height="44" rx="10" className={node} />
          <text x="230" y="71" textAnchor="middle" fill="#ecebe6">
            creator
          </text>
          <line x1="205" y1="88" x2="120" y2="178" stroke="#5f5d58" markerEnd="url(#arrow)" />
          <line x1="255" y1="88" x2="340" y2="178" stroke="#5f5d58" markerEnd="url(#arrow)" />
          <text x="132" y="132" textAnchor="end">
            created
          </text>
          <text x="328" y="132">
            created
          </text>
          <rect x="40" y="180" width="140" height="44" rx="10" className={node} />
          <text x="110" y="207" textAnchor="middle" fill="#ecebe6">
            buyer
          </text>
          <rect x="280" y="180" width="140" height="44" rx="10" className={node} />
          <text x="350" y="207" textAnchor="middle" fill="#ecebe6">
            seller
          </text>
          <line
            x1="182"
            y1="202"
            x2="276"
            y2="202"
            stroke="#c98d62"
            strokeDasharray="5 4"
            markerEnd="url(#arrow-c)"
          />
          <text x="230" y="258" textAnchor="middle" fill="#c98d62">
            related-party receipt
          </text>
          <text x="230" y="278" textAnchor="middle" fontSize="11">
            not revenue
          </text>

          <line x1="480" y1="30" x2="480" y2="280" stroke="#2a2927" />

          {/* right: no link found */}
          <text x="730" y="22" textAnchor="middle" fill="#ecebe6" fontSize="12" letterSpacing="2">
            NO LINK FOUND WITHIN 3 HOPS
          </text>
          <rect
            x="560"
            y="44"
            width="120"
            height="44"
            rx="10"
            className={node}
            strokeDasharray="3 3"
          />
          <text x="620" y="71" textAnchor="middle">
            its creator
          </text>
          <rect
            x="780"
            y="44"
            width="120"
            height="44"
            rx="10"
            className={node}
            strokeDasharray="3 3"
          />
          <text x="840" y="71" textAnchor="middle">
            its creator
          </text>
          <line x1="620" y1="88" x2="610" y2="178" stroke="#5f5d58" markerEnd="url(#arrow)" />
          <line x1="840" y1="88" x2="850" y2="178" stroke="#5f5d58" markerEnd="url(#arrow)" />
          <rect x="540" y="180" width="140" height="44" rx="10" className={node} />
          <text x="610" y="207" textAnchor="middle" fill="#ecebe6">
            buyer
          </text>
          <rect x="780" y="180" width="140" height="44" rx="10" className={node} />
          <text x="850" y="207" textAnchor="middle" fill="#ecebe6">
            seller
          </text>
          <line x1="682" y1="202" x2="776" y2="202" stroke="#e7c79b" markerEnd="url(#arrow-e)" />
          <text x="730" y="258" textAnchor="middle" fill="#e7c79b">
            external revenue
          </text>
          <text x="730" y="278" textAnchor="middle" fontSize="11">
            a sale from someone else
          </text>
        </g>
      </svg>
      <figcaption className="mt-6 text-center text-[0.82rem] text-faint">
        Links Kashf checks: who created each account, shared public keys, and who funded a payer in
        the days before it paid. The same rules in every statement.
      </figcaption>
    </figure>
  );
}

export function VerifySection({ net }: { net: NetworkConfig }) {
  const topicUrl = `${net.mirrorUrl}/api/v1/topics/${net.attestTopic}/messages?order=desc&limit=5`;
  return (
    <section className="mx-auto max-w-[1240px] px-6 pt-28 sm:px-8">
      <Schedule n={4} id="verify" title="Verify it yourself" />
      <div className="mt-10 grid gap-12 lg:grid-cols-[1fr_1.3fr]">
        <div className="space-y-5 text-muted">
          <p>
            A Kashf statement is a pure function of public data. Its hash is the SHA-256 of the
            statement's canonical JSON, and each paid statement's hash is published on Hedera in an
            ATTEST message before the buyer gets the reply.
          </p>
          <p>
            Anyone can read the attestation, gather the same facts from a mirror node and run the
            same engine ({METHOD}). Equal hashes mean the same statement, column by column.{" "}
            <a
              href="#check"
              className="text-paper underline decoration-faint underline-offset-4 hover:text-copper"
            >
              Check an agent
            </a>{" "}
            does exactly this in your browser.
          </p>
        </div>
        <div className="min-w-0 space-y-6">
          <Code
            title="1 · Read the attestations: straight from a mirror node, no Kashf server"
            code={`curl "${topicUrl}"`}
          />
          <Code
            title="2 · Rebuild and compare: this page, from the mirror node, in your browser"
            code={`${pageOrigin()}/?net=${net.network}&account=<0.0.x>`}
          />
          <Kicker className="text-faint">
            shows “Same hash.” or the list of fields that differ
          </Kicker>
        </div>
      </div>
    </section>
  );
}

/** Where this page is served from, for the rebuild link (empty outside a browser). */
const pageOrigin = () => (typeof window === "undefined" ? "" : window.location.origin);

function Code({ title, code }: { title: string; code: string }) {
  return (
    <div>
      <p className="text-[0.85rem] text-paper/90">{title}</p>
      <pre className="mt-2 overflow-x-auto rounded-xl border border-rule bg-ink-2 px-5 py-4 font-mono text-[0.8rem] leading-relaxed text-paper">
        <code>{code}</code>
      </pre>
    </div>
  );
}
