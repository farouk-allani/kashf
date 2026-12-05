// The frame around every part: the copper bar, the header with the network switch, and the footer
// that states the method, its parameters and its limit.
import {
  METHOD,
  NO_LINK_LIMIT,
  facilitatorAccounts,
  hashscanAccount,
  hashscanTopic,
  type Network,
} from "@kashf/core";
import type { ReactNode } from "react";
import type { NetworkConfig, WebConfig } from "../config.ts";
import { ExtLink } from "./ui.tsx";

/**
 * Kashf's mark: a K whose lower leg has come away from the stem and is lit copper. The stem and arm
 * are the agent's own books; the detached leg is the part that came from someone else. The leg
 * mirrors the arm and stops where the arm stops, cut parallel to it with one even gap; every
 * corner is rounded.
 */
export function Mark({ className = "size-8" }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden>
      <path
        d="M5.6 5L8.3 5Q9.5 5 9.5 6.2L9.5 11.7Q9.5 12.6 10.14 11.96L16.11 5.99Q17.1 5 18.5 5L22.7 5Q24.3 5 23.17 6.13L10.14 19.16Q9.5 19.8 9.5 20.7L9.5 25.8Q9.5 27 8.3 27L5.6 27Q4 27 4 25.4L4 6.6Q4 5 5.6 5Z"
        fill="currentColor"
      />
      <path
        d="M12.1 20.02L13.72 18.4Q14.71 17.41 15.7 18.4L23.31 26.01Q24.3 27 22.9 27L18.5 27Q17.1 27 16.11 26.01L12.1 22Q11.11 21.01 12.1 20.02Z"
        className="fill-copper"
      />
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
          <Row k="facilitators" v={String(facilitatorAccounts(net.facilitatorFeePayers).length)} />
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
