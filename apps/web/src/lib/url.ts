// The page's state that is worth a link: the network and what is being checked, an account
// (`?net=testnet&account=…`) or an ENS name (`?net=testnet&name=…`). The API's statement reply
// links here with `?net=…&account=…`.
import { AccountId, Network } from "@kashf/core";
import { ensName } from "@kashf/ens";
import { looksLikeEnsName } from "../data/ens.ts";

export type PageState = { network: Network | null; account: string | null; name: string | null };

/** What the check box or a link asks for: an account ID or an ENS name (normalized), else null. */
export function parseTarget(input: string): { account: string } | { name: string } | null {
  const v = input.trim();
  if (AccountId.safeParse(v).success) return { account: v };
  if (looksLikeEnsName(v)) return { name: ensName(v) };
  return null;
}

export function readPageState(search: string): PageState {
  const q = new URLSearchParams(search);
  const net = Network.safeParse(q.get("net"));
  const named = parseTarget(q.get("name") ?? "");
  const name = named && "name" in named ? named.name : null;
  const account = name ? null : q.get("account")?.trim() || null;
  return { network: net.success ? net.data : null, account, name };
}

export function writePageState(state: PageState, defaultNetwork: Network): string {
  const q = new URLSearchParams();
  if (state.network && state.network !== defaultNetwork) q.set("net", state.network);
  if (state.name) q.set("name", state.name);
  else if (state.account) q.set("account", state.account);
  const s = q.toString();
  return s ? `?${s}` : "";
}

/** The period a quote link asks about: the last 30 days. */
export const QUOTE_WINDOW_DAYS = 30;

const DAY_MS = 86_400_000;
const isoDay = (ms: number) => `${new Date(ms).toISOString().slice(0, 10)}T00:00:00Z`;

/**
 * A free quote for an account's statement on its network's API: the last 30 days up to the next
 * UTC midnight (the API pulls an end in the future back to now), so the link is the same all day.
 */
export function quoteUrl(apiUrl: string, account: string, network: Network, nowMs: number): string {
  const nextMidnight = (Math.floor(nowMs / DAY_MS) + 1) * DAY_MS;
  const q = new URLSearchParams({
    account,
    from: isoDay(nextMidnight - (QUOTE_WINDOW_DAYS + 1) * DAY_MS),
    to: isoDay(nextMidnight),
    network,
  });
  return `${apiUrl}/v1/quote?${q.toString()}`;
}
