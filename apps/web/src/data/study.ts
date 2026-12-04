// Kashf's study of Hedera x402 payments: aggregate numbers only, never an account ID (ADR-005).
// These are the Dec 2, 2026 figures (research script, both documented facilitators). The refresh
// with `kashf study` replaces them; until then the page says which run they come from.

export const STUDY = {
  run: "Dec 2, 2026",
  window: "Jun 11 to Nov 27, 2026",
  scope: "Blocky402 and Launa on Hedera mainnet",
  payments: "about 85",
  sellers: "about a dozen",
  familyShare: { linked: 45, of: 49 },
  noLinkEver: "about $2.62 USDC + 0.06 HBAR",
  oneBuyer: { payments: 27, of: 31 },
  caveat:
    "A few transfers in the count are facilitator test funding; the refresh filters them out and shows the hackathon period apart.",
} as const;
