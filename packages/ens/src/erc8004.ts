// ERC-8004 identity registration file (registration-v1): what an agent's agentURI (the ERC-721
// tokenURI) points to. Kashf keeps its file on chain as a base64 data: URI, so the registry entry,
// the claimed ENS name and the ENSIP-25 record check each other with no web host in between.
// Kashf uses the identity registry only: the file carries no `supportedTrust` entry, so ERC-8004
// serves discovery here (the spec's words), and Kashf's statements stay the evidence.
// Pure: no network. TextEncoder/TextDecoder/btoa/atob exist in Node and in browsers.

export const REGISTRATION_V1 = "https://eips.ethereum.org/EIPS/eip-8004#registration-v1";

export type RegistryEntry = { chainId: number; registry: string; agentId: bigint };

export type RegistrationFile = {
  type: typeof REGISTRATION_V1;
  name: string;
  description: string;
  image: string;
  services: { name: string; endpoint: string; version?: string }[];
  x402Support: boolean;
  active: boolean;
  registrations: { agentId: number | string; agentRegistry: string }[];
};

/** `{namespace}:{chainId}:{identityRegistry}`, the form the registration file lists. */
export const agentRegistryId = (chainId: number, registry: string) =>
  `eip155:${chainId}:${registry}`;

export function parseAgentRegistryId(id: string): { chainId: number; registry: string } | null {
  const m = /^eip155:([1-9][0-9]*):(0x[0-9a-fA-F]{40})$/.exec(id);
  if (!m?.[1] || !m[2]) return null;
  const chainId = Number(m[1]);
  return Number.isSafeInteger(chainId) ? { chainId, registry: m[2] } : null;
}

export type AgentProfile = {
  name: string;
  description: string;
  image: string;
  /** The agent's page. */
  web: string;
  /** The paid x402 endpoint. */
  x402: string;
  /** The ENS name the agent claims; ENSIP-25 confirms it on the name's side. */
  ensName: string;
  /** Known once the registry has assigned the agent ID (set with setAgentURI after register). */
  registration?: RegistryEntry;
};

export function buildRegistrationFile(p: AgentProfile): RegistrationFile {
  const r = p.registration;
  return {
    type: REGISTRATION_V1,
    name: p.name,
    description: p.description,
    image: p.image,
    services: [
      { name: "web", endpoint: p.web },
      { name: "x402", endpoint: p.x402 },
      { name: "ENS", endpoint: p.ensName, version: "v1" },
    ],
    x402Support: true,
    active: true,
    registrations: r
      ? [
          {
            agentId:
              r.agentId <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(r.agentId) : `${r.agentId}`,
            agentRegistry: agentRegistryId(r.chainId, r.registry),
          },
        ]
      : [],
  };
}

const DATA_JSON_BASE64 = "data:application/json;base64,";

export function encodeAgentUri(file: RegistrationFile): string {
  const bytes = new TextEncoder().encode(JSON.stringify(file));
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return `${DATA_JSON_BASE64}${btoa(binary)}`;
}

/** The JSON text of a data: URI agentURI. Other schemes need a fetch, which callers do. */
export function decodeAgentUri(uri: string): string {
  const m = /^data:([^,]*),(.*)$/s.exec(uri);
  if (!m) throw new Error(`agentURI is not a data: URI; fetch it instead: ${uri.slice(0, 60)}`);
  const meta = m[1] ?? "";
  const body = m[2] ?? "";
  if (!/^application\/json\b/.test(meta)) throw new Error(`agentURI is not JSON: data:${meta}`);
  if (meta.split(";").includes("base64")) {
    const binary = atob(body);
    const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  }
  return decodeURIComponent(body);
}

export type ParsedRegistration = {
  name: string;
  /** Every ENS name the file claims, from services (or the older `endpoints`) named ENS. */
  ensNames: string[];
  /** Registrations the file lists; malformed ones are left out. */
  registrations: RegistryEntry[];
};

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

export function parseRegistrationFile(json: string): ParsedRegistration {
  const raw: unknown = JSON.parse(json);
  if (!isRecord(raw) || raw.type !== REGISTRATION_V1) {
    throw new Error("not an ERC-8004 registration-v1 file");
  }
  if (typeof raw.name !== "string" || !raw.name) throw new Error("registration file has no name");
  const services = [raw.services, raw.endpoints].flatMap((list) =>
    Array.isArray(list) ? list.filter(isRecord) : [],
  );
  const ensNames = services
    .filter((s) => typeof s.name === "string" && s.name.toLowerCase() === "ens")
    .map((s) => s.endpoint)
    .filter((e): e is string => typeof e === "string" && e.length > 0);
  const registrations = (Array.isArray(raw.registrations) ? raw.registrations : [])
    .filter(isRecord)
    .flatMap((r): RegistryEntry[] => {
      const where =
        typeof r.agentRegistry === "string" ? parseAgentRegistryId(r.agentRegistry) : null;
      const id =
        typeof r.agentId === "number" || typeof r.agentId === "string" ? `${r.agentId}` : "";
      if (!where || !/^(0|[1-9][0-9]*)$/.test(id)) return [];
      return [{ ...where, agentId: BigInt(id) }];
    });
  return { name: raw.name, ensNames: [...new Set(ensNames)], registrations };
}

/** The file lists this exact registry entry (address compared case-insensitively). */
export function registrationListsAgent(file: ParsedRegistration, entry: RegistryEntry): boolean {
  return file.registrations.some(
    (r) =>
      r.chainId === entry.chainId &&
      r.registry.toLowerCase() === entry.registry.toLowerCase() &&
      r.agentId === entry.agentId,
  );
}
