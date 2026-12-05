import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { ErrorBody } from "@kashf/core";
import handler from "../src/hosted.ts";
import { FAKE_KEY, mainnetEnv } from "./env-samples.ts";

describe("hosted entry, while its environment is refused", () => {
  let server: Server;
  let url: string;
  const saved = { ...process.env };
  /** Replaces the process environment with `env` for one test. */
  const useEnv = (env: Record<string, string>) => {
    for (const name of Object.keys(process.env)) delete process.env[name];
    Object.assign(process.env, env);
  };
  beforeAll(async () => {
    server = createServer((req, res) => void handler(req, res));
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterEach(() => useEnv(saved as Record<string, string>));
  afterAll(async () => {
    await new Promise<void>((done) => server.close(() => done()));
  });

  it("says which network it is and why, without naming a setting, and refuses the rest", async () => {
    useEnv({ KASHF_NETWORK: "nowhere" });
    const health = await fetch(`${url}/healthz`);
    expect(health.status).toBe(503);
    const text = await health.text();
    expect(JSON.parse(text)).toEqual({
      ok: false,
      network: null,
      serving: false,
      reason: "not_configured",
    });
    expect(text).not.toContain("KASHF_NETWORK");
    const other = await fetch(`${url}/`);
    expect(other.status).toBe(503);
    expect(ErrorBody.parse(await other.json()).error).toBe("upstream_unavailable");
  });

  it("on mainnet without the signing key: not configured, and the paid route refuses", async () => {
    const env = mainnetEnv();
    delete env.KASHF_MAINNET_KEY;
    useEnv(env);
    expect(await (await fetch(`${url}/healthz`)).json()).toEqual({
      ok: false,
      network: "mainnet",
      serving: false,
      reason: "not_configured",
    });
    const paid = await fetch(`${url}/v1/statement`, { method: "POST", body: "{}" });
    expect(paid.status).toBe(503);
    expect(paid.headers.get("payment-required")).toBeNull();
  });

  it("on mainnet with a key but without Farouk's approval: not approved", async () => {
    useEnv({ ...mainnetEnv(), KASHF_MAINNET_KEY: FAKE_KEY, API_MAINNET_APPROVED: "false" });
    const health = await fetch(`${url}/healthz`);
    const text = await health.text();
    expect(JSON.parse(text)).toMatchObject({ network: "mainnet", reason: "not_approved" });
    expect(text).not.toContain(FAKE_KEY);
  });
});
