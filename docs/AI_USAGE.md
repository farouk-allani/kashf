# AI usage disclosure

ETHGlobal requires a clear record of where and how AI tools were used. Keep it honest and current. One row per task.

## Tools
- Claude Code (coding assistant), and Claude (research, idea stress test and planning before the hackathon). Commits carry no AI co-author line; this file is the disclosure.
- Inside the product: an LLM writes the plain-words note on each statement, bought over x402 from a third-party seller (ADR-008), with a template fallback. The numbers come from the deterministic books engine, never from the LLM (number guard).

## Planning artifacts (written before kickoff with AI assistance, reviewed and decided by Farouk)
- `docs/SPEC.md`, `docs/ARCHITECTURE.md`, `docs/BACKLOG.md`, `docs/DECISIONS.md`, `docs/DEMO_SCRIPT.md`, `docs/SUBMISSION_CHECKLIST.md`, `CLAUDE.md`, `.claude/commands/`, `.claude/skills/` (reference notes from library docs, checked Nov 26 – Dec 2, 2026)
- Location: kept out of git during the build (Farouk's choice). Before submission, T4.10 decides whether they are committed, and this line will then say where they are.
- Dec 2, 2026: idea reset after Hedera's new tracks; Kashf stress-tested (competitor search, attacks, odds). Farouk chose the idea and made the calls (including not validating the idea with judges).
- Pre-hackathon research (not part of this repo's code): the Hedera x402 study script, Dec 2, 2026 (read-only, public mirror node).

## Per-task log

| Task | What AI generated | What Farouk decided, wrote or reviewed |
|---|---|---|
| T1.1 (Dec 3) | Claude Code wrote the scaffold: pnpm workspace and package layout, strict TypeScript, ESLint + Prettier, Vitest, the pre-commit secret check (`scripts/check-secrets.sh`) and its tests, the purity lint rule for the pure packages, the banned-words and hard-coded-ID guard tests, and the offline Hedera SDK smoke test. One commit per step (9 commits). | Farouk wrote the task, its acceptance criteria and the repo rules before kickoff (exact SDK pin, local-only planning files, secret handling, accounting words) and started the session. The step plan and the tool versions (TypeScript 6.0.3, Prettier 3.10.1) were stated in the session before the work began. |
| T1.2 (Dec 4) | Claude Code wrote the x402 spike in `spikes/x402`: the workspace package with `@x402/*` 2.32.0 pinned, the read-only facilitator `/supported` probe, the seller (metered USDC price from the request body, HBAR price from the mirror exchange rate, one route with both), the buyer (HBAR opt-in, asset choice), and the results README. It read the 2.32.0 type definitions to answer the spike's questions and ran the testnet payment. 5 commits. | Farouk wrote the spike's questions, timebox and fallback before kickoff, created and funded the two testnet accounts, and started the session. The step plan was stated in the session before the work began; the version decision (2.32.0, 2.16.0 not needed) follows the plan's order. |
| T1.5 (Dec 4) | Claude Code wrote the HCS spike in `spikes/hcs`: the worst-case ATTEST builder and its 1000-byte guard, an idempotent testnet setup (Kashf's testnet account with its EVM alias, the `kashf-attestations` and `kashf-ledger` topics with Kashf's submit key), the ATTEST publish and mirror read-back (pagination, base64, idempotent by payment transaction), the customer-owned topic with a one-of-two key list, and the results README. It ran the testnet transactions. 5 commits. | Farouk wrote the spike's questions, timebox and fallback before kickoff, created the testnet accounts that pay for and act in the test, and started the session. The step plan was stated in the session before the work began; the entity-name limit the spike found is proposed to him as a decision. |
