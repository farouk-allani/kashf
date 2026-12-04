// T1.2 question 3: does Blocky402 list hedera:mainnet (and hedera:testnet) with the exact scheme?
// Read-only GET on both facilitators; no transaction is sent.
import { spikeEnv } from "./env.ts";

type Kind = { x402Version?: number; scheme?: string; network?: string; extra?: unknown };
type Supported = { kinds?: Kind[]; extensions?: unknown; signers?: unknown };

const env = spikeEnv();

for (const [label, url] of [
  ["testnet", env.facilitatorUrl],
  ["mainnet", env.mainnetFacilitatorUrl],
] as const) {
  const res = await fetch(`${url}/supported`);
  const body = (await res.json()) as Supported;
  console.log(`\n${label} ${url}/supported → HTTP ${res.status}`);
  for (const k of body.kinds ?? []) {
    console.log(`  v${k.x402Version} ${k.scheme} ${k.network} extra=${JSON.stringify(k.extra)}`);
  }
  if (body.signers) console.log(`  signers=${JSON.stringify(body.signers)}`);
  if (body.extensions) console.log(`  extensions=${JSON.stringify(body.extensions)}`);
  const hedera = (body.kinds ?? []).filter((k) => k.network?.startsWith("hedera:"));
  console.log(
    `  hedera kinds: ${hedera.map((k) => `${k.scheme}@${k.network}`).join(", ") || "none"}`,
  );
}
