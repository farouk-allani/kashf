// The frame around every part: the copper bar, the header with the network switch, and the footer
// that states the method, its parameters and its limit.
import { METHOD, NO_LINK_LIMIT, hashscanAccount, hashscanTopic, type Network } from "@kashf/core";
import type { ReactNode } from "react";
import type { NetworkConfig, WebConfig } from "../config.ts";
import { ExtLink } from "./ui.tsx";

/**
 * Kashf's mark: a K whose lower leg has come away from the stem and is lit copper. The stem and arm
 * are the agent's own books; the detached leg is the part that came from someone else.
 */
export function Mark({ className = "size-8" }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden>
      <rect x="4" y="5" width="5.5" height="22" fill="currentColor" />
      <path d="M9.5 12.6 17.1 5h7.2L9.5 19.8z" fill="currentColor" />
      <path d="M14.6 18h7.2l8.2 9h-7.2z" className="fill-copper" />
    </svg>
  );
}

export function Logo() {
  return (
    <a href="./" className="group flex items-center gap-2.5" aria-label="Kashf, home">
      <Mark className="size-8 text-paper transition-transform duration-300 group-hover:-translate-y-px" />
      <span className="type-display text-[1.45rem] leading-none tracking-[-0.03em]">kashf</span>
    </a>
  );
}

export function TopBar({ network }: { network: Network }) {
  return (
    <div className="bg-copper text-ink">
      <p className="mx-auto max-w-[1240px] px-6 py-1.5 text-center font-mono text-[0.7rem] font-medium uppercase tracking-[0.16em] sm:px-8">
        {network === "mainnet"
          ? "Hedera mainnet · statements paid in USDC or HBAR over x402"
          : "Hedera testnet · statements paid in testnet USDC over x402"}
      </p>
    </div>
  );
}

const NAV = [
  ["#books", "Kashf's books"],
  ["#check", "Check an agent"],
  ["#study", "Study"],
  ["#verify", "Verify"],
] as const;

export function Header({
  network,
  networks,
  onNetwork,
}: {
  network: Network;
  networks: Network[];
  onNetwork: (n: Network) => void;
}) {
  return (
    <header className="sticky top-0 z-30 border-b border-rule bg-ink/80 backdrop-blur-md">
      <div className="mx-auto flex max-w-[1240px] items-center justify-between gap-3 px-5 py-3.5 sm:gap-6 sm:px-8">
        <Logo />
        <nav className="hidden items-center gap-7 text-[0.85rem] text-muted md:flex">
          {NAV.map(([href, label]) => (
            <a key={href} href={href} className="transition-colors hover:text-paper">
              {label}
            </a>
          ))}
        </nav>
        <div
          role="radiogroup"
          aria-label="Network"
          className="flex rounded-full border border-rule p-0.5 font-mono text-[0.7rem] uppercase tracking-[0.12em]"
        >
          {networks.map((n) => (
            <button
              key={n}
              type="button"
              role="radio"
              aria-checked={n === network}
              onClick={() => onNetwork(n)}
              className={`rounded-full px-2.5 py-1.5 transition-colors sm:px-3 ${
                n === network ? "bg-paper text-ink" : "text-muted hover:text-paper"
              }`}
            >
              {n}
            </button>
          ))}
        </div>
      </div>
    </header>
  );
}

export function Footer({ config, net }: { config: WebConfig; net: NetworkConfig }) {
  const p = config.params;
  return (
    <footer className="mt-32 border-t border-rule">
      <div className="mx-auto grid max-w-[1240px] gap-10 px-6 py-12 text-[0.85rem] text-muted sm:px-8 md:grid-cols-[1.4fr_1fr_1fr]">
        <div className="space-y-4">
          <Logo />
          <p className="max-w-md">
            {NO_LINK_LIMIT} Kashf puts each payment in a column from public data; anyone can rebuild
            it and get the same hash.
          </p>
        </div>
        <dl className="space-y-1.5 font-mono text-[0.75rem]">
          <Row k="method" v={METHOD} />
          <Row k="lineage hops" v={String(p.hops)} />
          <Row k="hub at" v={`${p.hubMin}+ creations`} />
          <Row k="funding window" v={`${p.fundingWindowDays} days`} />
          <Row k="facilitators" v={String(net.facilitatorFeePayers.length)} />
        </dl>
        <ul className="space-y-1.5 font-mono text-[0.75rem]">
          <li>
            <ExtLink href={hashscanAccount(net.network, net.kashfAccount)}>
              KASHF {net.kashfAccount}
            </ExtLink>
          </li>
          <li>
            <ExtLink href={hashscanTopic(net.network, net.attestTopic)}>
              kashf-attestations {net.attestTopic}
            </ExtLink>
          </li>
          <li>
            <ExtLink href={hashscanTopic(net.network, net.ledgerTopic)}>
              kashf-ledger {net.ledgerTopic}
            </ExtLink>
          </li>
          <li className="pt-2 text-faint">{net.network}</li>
        </ul>
      </div>
    </footer>
  );
}

function Row({ k, v }: { k: string; v: ReactNode }) {
  return (
    <div className="flex justify-between gap-6 border-b border-rule/60 pb-1.5">
      <dt className="text-faint">{k}</dt>
      <dd className="text-paper">{v}</dd>
    </div>
  );
}

/** Vertical light falling through ledger column rules: the hero's background. */
export function Flutes() {
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
      <div className="flutes absolute inset-0" />
      <div className="absolute inset-x-0 bottom-0 h-40 bg-gradient-to-b from-transparent to-ink" />
    </div>
  );
}
