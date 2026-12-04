// One mirror client and one hub cache per network for the whole page: the client paces requests to
// MIRROR_MAX_RPS and caches answers, the hub cache only ever grows (packages/mirror).
import type { Network } from "@kashf/core";
import { HubCache, MirrorClient } from "@kashf/mirror";
import type { WebConfig } from "../config.ts";

const clients = new Map<Network, { client: MirrorClient; hubCache: HubCache }>();

export function mirrorFor(config: WebConfig, network: Network) {
  let c = clients.get(network);
  const net = config.networks[network];
  if (!net) throw new Error(`${network} is not configured`);
  if (!c) {
    c = {
      client: new MirrorClient({ baseUrl: net.mirrorUrl, maxRps: config.mirror.maxRps }),
      hubCache: new HubCache(),
    };
    clients.set(network, c);
  }
  return c;
}
