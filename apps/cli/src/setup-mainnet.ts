// T1.8: Kashf on Hedera mainnet, one step at a time (ADR-007). Every transaction is confirmed by
// Farouk in the session first; steps that sign need `--confirm <step>` so nothing is sent by
// accident. Idempotent: a step already done changes nothing.
//   pnpm --filter @kashf/cli setup:mainnet key        generate KASHF's ECDSA key into .env (no tx)
// The key goes straight into .env and is never printed; only the public EVM address is shown.
import { PrivateKey } from "@hiero-ledger/sdk";
import { need, optional, saveToEnv } from "./env.ts";

function kashfKey(): PrivateKey {
  return PrivateKey.fromStringECDSA(need("KASHF_MAINNET_KEY"));
}

/** Step 1: KASHF's key. Reused if present; the EVM address is what Farouk sends the capital to. */
function key(): void {
  if (optional("KASHF_MAINNET_KEY")) {
    console.log("[key] KASHF_MAINNET_KEY already set: unchanged");
  } else {
    saveToEnv("KASHF_MAINNET_KEY", PrivateKey.generateECDSA().toStringRaw());
    console.log("[key] new ECDSA key saved to .env as KASHF_MAINNET_KEY (not printed)");
  }
  const evm = `0x${kashfKey().publicKey.toEvmAddress()}`;
  console.log(`[key] KASHF's EVM address (public): ${evm}`);
  if (!optional("KASHF_MAINNET_ID")) {
    console.log(
      `[key] next: from FAROUK_MAINNET_WALLET_ID, send at most ${need("KASHF_CAPITAL_HBAR")} HBAR ` +
        "to that address (owner capital, ADR-007). The transfer creates KASHF on mainnet with " +
        "this key's EVM alias; then run `setup:mainnet verify`.",
    );
  }
}

const steps: Record<string, () => void | Promise<void>> = { key };
const step = process.argv[2] ?? "";
const run = steps[step];
if (!run) {
  throw new Error(`usage: setup-mainnet.ts <${Object.keys(steps).join("|")}>`);
}
await run();
