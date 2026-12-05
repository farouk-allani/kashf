import { describe, expect, it } from "vitest";
import {
  REGISTRATION_V1,
  agentRegistryId,
  buildRegistrationFile,
  decodeAgentUri,
  encodeAgentUri,
  parseAgentRegistryId,
  parseRegistrationFile,
  registrationListsAgent,
} from "../src/erc8004.ts";

// ERC-8004 (eips.ethereum.org/EIPS/eip-8004, read Dec 5, 2026): agentRegistry is
// "{namespace}:{chainId}:{identityRegistry}". The Sepolia IdentityRegistry from the
// erc-8004-contracts README; the names are the spec's own examples.
const SEPOLIA = 11155111;
const REGISTRY = "0x8004A818BFB912233c491871b3d84c89A494BD9e";

const profile = {
  name: "Example agent",
  description: "An example — with a non-ASCII dash.",
  image: "https://example.com/agentimage.png",
  web: "https://web.agentxyz.com",
  x402: "https://api.agentxyz.com/v1/pay",
  ensName: "vitalik.eth",
};

describe("ERC-8004 agentRegistry", () => {
  it("is namespace:chain:registry", () => {
    expect(agentRegistryId(SEPOLIA, REGISTRY)).toBe(`eip155:${SEPOLIA}:${REGISTRY}`);
  });

  it("parses back, keeping the address as written", () => {
    expect(parseAgentRegistryId(`eip155:${SEPOLIA}:${REGISTRY}`)).toEqual({
      chainId: SEPOLIA,
      registry: REGISTRY,
    });
    expect(parseAgentRegistryId("solana:abc:xyz")).toBeNull();
    expect(parseAgentRegistryId(`eip155:${SEPOLIA}:0x1234`)).toBeNull();
  });
});

describe("ERC-8004 registration file", () => {
  it("before registration: the profile with no registrations entry", () => {
    const file = buildRegistrationFile(profile);
    expect(file.type).toBe(REGISTRATION_V1);
    expect(file.registrations).toEqual([]);
    expect(file.services).toEqual([
      { name: "web", endpoint: profile.web },
      { name: "x402", endpoint: profile.x402 },
      { name: "ENS", endpoint: profile.ensName, version: "v1" },
    ]);
    expect(file.x402Support).toBe(true);
    expect(file.active).toBe(true);
    expect(file).not.toHaveProperty("supportedTrust");
  });

  it("after registration: lists its own agent ID in the registry", () => {
    const file = buildRegistrationFile({
      ...profile,
      registration: { chainId: SEPOLIA, registry: REGISTRY, agentId: 42n },
    });
    expect(file.registrations).toEqual([
      { agentId: 42, agentRegistry: `eip155:${SEPOLIA}:${REGISTRY}` },
    ]);
  });

  it("round-trips through a base64 data: URI, non-ASCII included", () => {
    const file = buildRegistrationFile(profile);
    const uri = encodeAgentUri(file);
    expect(uri.startsWith("data:application/json;base64,")).toBe(true);
    expect(JSON.parse(decodeAgentUri(uri))).toEqual(file);
  });

  it("decodes a plain (not base64) JSON data: URI too", () => {
    expect(decodeAgentUri('data:application/json,{"a":1}')).toBe('{"a":1}');
    expect(decodeAgentUri("data:application/json;charset=utf-8,%7B%22a%22%3A1%7D")).toBe('{"a":1}');
  });

  it("refuses a URI it would have to fetch", () => {
    expect(() => decodeAgentUri("https://example.com/agent.json")).toThrow(/fetch/);
  });

  it("parses the claimed ENS names and the registrations", () => {
    const uri = encodeAgentUri(
      buildRegistrationFile({
        ...profile,
        registration: { chainId: SEPOLIA, registry: REGISTRY, agentId: 7n },
      }),
    );
    const parsed = parseRegistrationFile(decodeAgentUri(uri));
    expect(parsed.name).toBe(profile.name);
    expect(parsed.ensNames).toEqual([profile.ensName]);
    expect(parsed.registrations).toEqual([{ chainId: SEPOLIA, registry: REGISTRY, agentId: 7n }]);
    expect(
      registrationListsAgent(parsed, {
        chainId: SEPOLIA,
        registry: REGISTRY.toLowerCase(),
        agentId: 7n,
      }),
    ).toBe(true);
    expect(
      registrationListsAgent(parsed, { chainId: SEPOLIA, registry: REGISTRY, agentId: 8n }),
    ).toBe(false);
    expect(registrationListsAgent(parsed, { chainId: 1, registry: REGISTRY, agentId: 7n })).toBe(
      false,
    );
  });

  it("finds an ENS service whatever its case, and the legacy endpoints list", () => {
    const parsed = parseRegistrationFile(
      JSON.stringify({
        type: REGISTRATION_V1,
        name: "a",
        endpoints: [{ name: "ens", endpoint: "a.eth" }],
        registrations: [{ agentId: "3", agentRegistry: `eip155:${SEPOLIA}:${REGISTRY}` }],
      }),
    );
    expect(parsed.ensNames).toEqual(["a.eth"]);
    expect(parsed.registrations[0]?.agentId).toBe(3n);
  });

  it.each([
    ["not JSON", "{"],
    ["another type", JSON.stringify({ type: "x", name: "a" })],
    ["no name", JSON.stringify({ type: REGISTRATION_V1 })],
  ])("refuses %s", (_label, text) => {
    expect(() => parseRegistrationFile(text)).toThrow();
  });
});
