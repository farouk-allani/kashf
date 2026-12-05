import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ErrorBody } from "@kashf/core";
import handler from "../src/hosted.ts";

describe("hosted entry", () => {
  let server: Server;
  let url: string;
  const saved = process.env.KASHF_NETWORK;
  beforeAll(async () => {
    process.env.KASHF_NETWORK = "nowhere"; // an environment the loader refuses
    server = createServer((req, res) => void handler(req, res));
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    if (saved === undefined) delete process.env.KASHF_NETWORK;
    else process.env.KASHF_NETWORK = saved;
    await new Promise<void>((done) => server.close(() => done()));
  });

  it("answers 503 with no setting in the body while the environment is refused", async () => {
    const r = await fetch(`${url}/healthz`);
    expect(r.status).toBe(503);
    const text = await r.text();
    expect(ErrorBody.parse(JSON.parse(text)).error).toBe("upstream_unavailable");
    expect(text).not.toContain("KASHF_NETWORK");
    // Not cached: the next request tries to start again.
    expect((await fetch(`${url}/`)).status).toBe(503);
  });
});
