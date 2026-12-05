// The page's state that is worth a link: the network and the account being checked
// (`?net=testnet&account=…`). The API's statement reply links here with `?net=…&account=…`.
import { Network } from "@kashf/core";

export type PageState = { network: Network | null; account: string | null };

export function readPageState(search: string): PageState {
  const q = new URLSearchParams(search);
  const net = Network.safeParse(q.get("net"));
  const account = q.get("account")?.trim() || null;
  return { network: net.success ? net.data : null, account };
}

export function writePageState(state: PageState, defaultNetwork: Network): string {
  const q = new URLSearchParams();
  if (state.network && state.network !== defaultNetwork) q.set("net", state.network);
  if (state.account) q.set("account", state.account);
  const s = q.toString();
  return s ? `?${s}` : "";
}
