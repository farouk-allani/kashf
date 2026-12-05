import { describe, expect, it } from "vitest";
import {
  AGENT_REGISTRATION_VALUE,
  agentRegistrationKey,
  isAgentRegistrationVerified,
  parseAgentRegistrationKey,
  registryInteropAddress,
} from "../src/ensip25.ts";

// ENSIP-25 example (docs.ens.domains/ensip/25, read Dec 5, 2026): the ERC-8004 registry on
// Ethereum mainnet, agent 167.
const MAINNET_REGISTRY = "0x8004A169FB4a3325136EB29fA0ceB6D2e539a432";
const MAINNET_REGISTRY_7930 = "0x000100000101148004a169fb4a3325136eb29fa0ceb6d2e539a432";
const SPEC_KEY = `agent-registration[${MAINNET_REGISTRY_7930}][167]`;

describe("ENSIP-25 agent-registration key", () => {
  it("encodes the registry as an ERC-7930 address with its chain, lowercase", () => {
    expect(registryInteropAddress(1, MAINNET_REGISTRY)).toBe(MAINNET_REGISTRY_7930);
  });

  it("builds the spec's example key", () => {
    expect(agentRegistrationKey({ chainId: 1, registry: MAINNET_REGISTRY, agentId: 167n })).toBe(
      SPEC_KEY,
    );
  });

  it("accepts the agent ID as a decimal string or a number", () => {
    const base = { chainId: 1, registry: MAINNET_REGISTRY };
    expect(agentRegistrationKey({ ...base, agentId: "167" })).toBe(SPEC_KEY);
    expect(agentRegistrationKey({ ...base, agentId: 167 })).toBe(SPEC_KEY);
  });

  it("keeps agent 0 (ERC-721 token IDs may start at 0)", () => {
    expect(agentRegistrationKey({ chainId: 1, registry: MAINNET_REGISTRY, agentId: 0n })).toBe(
      `agent-registration[${MAINNET_REGISTRY_7930}][0]`,
    );
  });

  it.each([
    ["a negative ID", -1],
    ["a fraction", 1.5],
    ["a bracket", "1]"],
    ["an empty ID", ""],
    ["leading zeros", "0167"],
  ])("refuses %s", (_label, agentId) => {
    expect(() =>
      agentRegistrationKey({ chainId: 1, registry: MAINNET_REGISTRY, agentId }),
    ).toThrow();
  });

  it("refuses a registry that is not a 20-byte address", () => {
    expect(() => registryInteropAddress(1, "0x1234")).toThrow();
  });

  it("parses the spec's key back to chain, registry and agent", () => {
    expect(parseAgentRegistrationKey(SPEC_KEY)).toEqual({
      chainId: 1,
      registry: MAINNET_REGISTRY.toLowerCase(),
      agentId: 167n,
    });
  });

  it.each([
    ["another record", "agent-context"],
    ["a malformed registry", "agent-registration[0x1234][1]"],
    ["a registry with no chain", "agent-registration[0x000100000014" + "ab".repeat(20) + "][1]"],
    ["a missing agent", `agent-registration[${MAINNET_REGISTRY_7930}][]`],
    ["trailing text", `${SPEC_KEY}x`],
  ])("returns null for %s", (_label, key) => {
    expect(parseAgentRegistrationKey(key)).toBeNull();
  });

  it("is verified by any non-empty value, as the spec says", () => {
    expect(AGENT_REGISTRATION_VALUE).toBe("1");
    expect(isAgentRegistrationVerified("1")).toBe(true);
    expect(isAgentRegistrationVerified("yes")).toBe(true);
    expect(isAgentRegistrationVerified("")).toBe(false);
    expect(isAgentRegistrationVerified(undefined)).toBe(false);
    expect(isAgentRegistrationVerified(null)).toBe(false);
  });
});
