// The parts of the Sepolia ENSv2 ABIs the spike uses (verified sources on Sourcify, Dec 5, 2026:
// PermissionedRegistry for .eth, PermissionedResolver, VerifiableFactory, UniversalResolverV2).
import { parseAbi } from "viem";

export const registryAbi = parseAbi([
  "function findOwner(string label) view returns (address)",
  "function findTokenId(string label) view returns (uint256)",
  "function findExpiry(string label) view returns (uint64)",
  "function getResolver(string label) view returns (address)",
  "function setResolver(uint256 anyId, address resolver)",
  "function roles(uint256 anyId, address account) view returns (uint256)",
]);

export const resolverAbi = parseAbi([
  "function ROOT_RESOURCE() view returns (uint256)",
  "function supportsInterface(bytes4 interfaceId) view returns (bool)",
  "function hasRootRoles(uint256 roleBitmap, address account) view returns (bool)",
  "function hasRoles(uint256 resource, uint256 roleBitmap, address account) view returns (bool)",
  "function roles(uint256 resource, address account) view returns (uint256)",
  "function grantSetterRoles(bytes setter, address account) returns (bool)",
  "function decodeSetter(bytes setter) pure returns (bytes, uint256, uint256)",
  "function setText(bytes name, string key, string value)",
  "function setData(bytes name, string key, bytes value)",
  "function multicall(bytes[] calls) returns (bytes[])",
  "function resolve(bytes name, bytes data) view returns (bytes)",
  "error EACUnauthorizedAccountRoles(uint256 resource, uint256 roleBitmap, address account)",
  "error EACCannotGrantRoles(uint256 resource, uint256 roleBitmap, address account)",
]);

export const factoryAbi = parseAbi([
  "function deployProxy(address implementation, uint256 salt, bytes data) returns (address)",
  "event ProxyDeployed(address indexed sender, address indexed proxyAddress, uint256 salt, address implementation)",
]);

export const resolverInitAbi = parseAbi([
  "struct Grant { address account; uint256 roleBitmap; }",
  "function initialize(Grant[] grants, bytes[] calls)",
]);

/** Profiles read through `resolve(name, data)` (resolvers and the UniversalResolver). */
export const profileAbi = parseAbi([
  "function text(bytes32 node, string key) view returns (string)",
  "function data(bytes32 node, string key) view returns (bytes)",
]);

export const universalResolverAbi = parseAbi([
  "function findResolver(bytes name) view returns (address, bytes32, uint256)",
  "function resolve(bytes name, bytes data) view returns (bytes, address)",
]);

/** PermissionedResolver roles (docs.ens.domains/ensv2/permissioned-resolver); admin = role << 128. */
export const ROLE_SET_TEXT = 1n << 4n;
export const ROLE_SET_DATA = 1n << 24n;
export const admin = (role: bigint) => role << 128n;

/**
 * ERC-8004 IdentityRegistry (eips.ethereum.org/EIPS/eip-8004 and abis/IdentityRegistry.json in
 * github.com/erc-8004/erc-8004-contracts, read Dec 5, 2026). An ERC-721: agent ID = token ID,
 * agentURI = tokenURI. On Sepolia an ERC-1967 proxy ("AgentIdentity", version 2.0.0), IDs from 0.
 */
export const identityRegistryAbi = parseAbi([
  "function register(string agentURI) returns (uint256 agentId)",
  "function setAgentURI(uint256 agentId, string newURI)",
  "function tokenURI(uint256 tokenId) view returns (string)",
  "function ownerOf(uint256 tokenId) view returns (address)",
  "function balanceOf(address owner) view returns (uint256)",
  "function name() view returns (string)",
  "function getVersion() view returns (string)",
  "event Registered(uint256 indexed agentId, string agentURI, address indexed owner)",
]);
