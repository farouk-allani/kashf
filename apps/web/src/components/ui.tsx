// Small pieces every part of the page shares: labels, rules, amounts, links, loading and empty states.
import type { ReactNode } from "react";
import { showAmount } from "../lib/format.ts";

export function Kicker({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <p
      className={`font-mono text-[0.72rem] font-medium uppercase tracking-[0.16em] text-muted ${className}`}
    >
      {children}
    </p>
  );
}

/** A section heading in the form of a statement schedule: "Schedule 1 · Kashf's own books". */
export function Schedule({
  n,
  title,
  id,
  aside,
}: {
  n: number;
  title: string;
  id: string;
  aside?: ReactNode;
}) {
  return (
    <header id={id} className="scroll-mt-24 border-t border-paper/80 pt-5">
      <div className="flex flex-wrap items-baseline justify-between gap-4">
        <div className="flex items-baseline gap-5">
          <span className="font-mono text-[0.78rem] text-copper">Schedule {n}</span>
          <h2 className="type-display text-[2.6rem] leading-none">{title}</h2>
        </div>
        {aside}
      </div>
    </header>
  );
}

export function LiveDot({ label }: { label: string }) {
  return (
    <span className="inline-flex items-center gap-2 font-mono text-[0.72rem] uppercase tracking-[0.16em] text-paper">
      <span className="relative flex size-2">
        <span className="absolute inline-flex size-full animate-ping rounded-full bg-copper opacity-60 motion-reduce:hidden" />
        <span className="relative inline-flex size-2 rounded-full bg-copper" />
      </span>
      {label}
    </span>
  );
}

export function Amount({
  amount,
  asset,
  usdcTokenId,
  className = "",
  unitClassName = "",
}: {
  amount: string;
  asset: string;
  usdcTokenId: string;
  className?: string;
  unitClassName?: string;
}) {
  const a = showAmount(amount, asset, usdcTokenId);
  return (
    <span className={`whitespace-nowrap ${className}`} title={a.exact}>
      {a.value}
      <span
        className={`ml-[0.3em] font-sans text-[0.42em] tracking-[0.06em] text-muted ${unitClassName}`}
      >
        {a.unit}
      </span>
    </span>
  );
}

export function ExtLink({
  href,
  children,
  className = "",
}: {
  href: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className={`underline decoration-faint decoration-1 underline-offset-4 transition-colors hover:text-copper hover:decoration-copper ${className}`}
    >
      {children}
      <span aria-hidden className="ml-1 text-[0.8em] text-faint">
        ↗
      </span>
    </a>
  );
}

export function Skeleton({ className = "" }: { className?: string }) {
  return <span className={`block animate-pulse rounded-lg bg-ink-3 ${className}`} aria-hidden />;
}

export function Notice({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="rounded-xl bg-ink-2 px-5 py-4 shadow-[inset_3px_0_0_var(--color-copper-dim)]">
      <p className="font-medium">{title}</p>
      {children && <div className="mt-1 text-muted">{children}</div>}
    </div>
  );
}

/** The accountant's double rule under a total. */
export function DoubleRule({ className = "" }: { className?: string }) {
  return (
    <div className={`space-y-[3px] ${className}`} aria-hidden>
      <div className="h-px bg-paper/70" />
      <div className="h-px bg-paper/70" />
    </div>
  );
}
