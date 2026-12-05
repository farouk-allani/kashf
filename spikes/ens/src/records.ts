// Reading and writing text/data records on a PermissionedResolver. Setters take the DNS-encoded
// name; reads go through resolve(name, text|data(node, key)).
import {
  type Address,
  type Hex,
  decodeFunctionResult,
  encodeFunctionData,
  namehash,
  toHex,
} from "viem";
import { packetToBytes } from "viem/ens";
import { profileAbi, resolverAbi } from "./abi.ts";
import { etherscanTx, publicClient, walletClient } from "./env.ts";

export const dnsName = (name: string): Hex => toHex(packetToBytes(name));

type Client = ReturnType<typeof publicClient>;

export async function readText(c: Client, resolver: Address, name: string, key: string) {
  const data = encodeFunctionData({
    abi: profileAbi,
    functionName: "text",
    args: [namehash(name), key],
  });
  const raw = await c.readContract({
    address: resolver,
    abi: resolverAbi,
    functionName: "resolve",
    args: [dnsName(name), data],
  });
  return decodeFunctionResult({ abi: profileAbi, functionName: "text", data: raw });
}

export async function readData(c: Client, resolver: Address, name: string, key: string) {
  const data = encodeFunctionData({
    abi: profileAbi,
    functionName: "data",
    args: [namehash(name), key],
  });
  const raw = await c.readContract({
    address: resolver,
    abi: resolverAbi,
    functionName: "resolve",
    args: [dnsName(name), data],
  });
  return decodeFunctionResult({ abi: profileAbi, functionName: "data", data: raw });
}

export type Wanted =
  { kind: "text"; key: string; value: string } | { kind: "data"; key: string; value: Hex };

/**
 * Sets every record whose current value differs, in one multicall from `keyVar`'s wallet.
 * Returns the transaction hash, or undefined when everything already matches.
 */
export async function writeRecords(
  keyVar: string,
  resolver: Address,
  name: string,
  wanted: Wanted[],
): Promise<Hex | undefined> {
  const c = publicClient();
  const calls: Hex[] = [];
  for (const w of wanted) {
    const current =
      w.kind === "text"
        ? await readText(c, resolver, name, w.key)
        : (await readData(c, resolver, name, w.key)).toLowerCase();
    const same = w.kind === "text" ? current === w.value : current === w.value.toLowerCase();
    console.log(`  ${same ? "=" : "→"} ${w.kind} ${w.key}`);
    if (same) continue;
    calls.push(
      w.kind === "text"
        ? encodeFunctionData({
            abi: resolverAbi,
            functionName: "setText",
            args: [dnsName(name), w.key, w.value],
          })
        : encodeFunctionData({
            abi: resolverAbi,
            functionName: "setData",
            args: [dnsName(name), w.key, w.value],
          }),
    );
  }
  if (calls.length === 0) return undefined;
  const wallet = walletClient(keyVar);
  const hash = await wallet.writeContract({
    address: resolver,
    abi: resolverAbi,
    functionName: "multicall",
    args: [calls],
  });
  const receipt = await c.waitForTransactionReceipt({ hash });
  console.log(`  ${calls.length} record(s) set: ${receipt.status} · ${etherscanTx(hash)}`);
  if (receipt.status !== "success") throw new Error(`multicall reverted: ${hash}`);
  return hash;
}
