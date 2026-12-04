// The README badge: "Kashf | external revenue 0.25 USDC · 3 customers", from the account's latest
// ATTEST. Plain SVG in the usual two-part badge shape; every value is escaped.
import type { Attest } from "@kashf/core";
import { formatAmount } from "./note.ts";

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Verdana 11px averages about 6.5 px per character; badges do not need exact metrics. */
const width = (s: string) => Math.round(s.length * 6.5) + 12;

export function badgeText(attest: Attest | undefined, usdcTokenId: string): string {
  if (!attest) return "no statement yet";
  const ext = Object.entries(attest.ext).map(([a, v]) => formatAmount(a, v, usdcTokenId));
  const n = attest.customers;
  const net = attest.net === "testnet" ? " · testnet" : "";
  return `external revenue ${ext.length ? ext.join(" + ") : "0"} · ${n} customer${n === 1 ? "" : "s"}${net}`;
}

export function badgeSvg(o: { label: string; text: string; link: string | null }): string {
  const lw = width(o.label);
  const rw = width(o.text);
  const w = lw + rw;
  const color = o.link ? "#2f6f4f" : "#6b6b6b";
  const title = esc(o.link ? `${o.label}: ${o.text} (${o.link})` : `${o.label}: ${o.text}`);
  const body =
    `<rect width="${lw}" height="20" fill="#333"/>` +
    `<rect x="${lw}" width="${rw}" height="20" fill="${color}"/>` +
    `<g fill="#fff" font-family="Verdana,DejaVu Sans,sans-serif" font-size="11" text-anchor="middle">` +
    `<text x="${lw / 2}" y="14">${esc(o.label)}</text>` +
    `<text x="${lw + rw / 2}" y="14">${esc(o.text)}</text></g>`;
  const inner = o.link ? `<a href="${esc(o.link)}">${body}</a>` : body;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="20" role="img" aria-label="${title}">` +
    `<title>${title}</title>${inner}</svg>`
  );
}
