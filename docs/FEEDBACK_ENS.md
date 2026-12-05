# Feedback for ENS

Kashf uses an ENS name to decide whose books it is keeping. The accounts a name lists with signed consent are one reporting entity, and a linked account the name does not list is shown as an undeclared related party. We built on Sepolia ENSv2 with Hedera accounts, which put several draft ENSIPs to work outside their usual EVM home. Written Dec 5, 2026, during ETHGlobal Agentic Markets.

## What we used

- **Sepolia ENSv2:** two names registered in the ENSv2 beta app (`kashf.eth` and the labelled demo entity `kashf-demo.eth`), each on its own PermissionedResolver, read through UniversalResolverV2. viem 2.58.8.
- **Draft ENSIP-26** agent records (`agent-context`, `agent-endpoint[x402]`, `agent-endpoint[web]`) on Kashf's name.
- **Draft ENSIP-28** owned accounts: Hedera testnet accounts (chain 296) listed with an EIP-712 consent signed by each account's own Hedera key.
- **Draft ENSIP-31** payment preference: USDC, then HBAR, on Hedera mainnet (chain 295), as ERC-7930 addresses.
- **Draft ENSIP-25** link to an ERC-8004 registration in the Sepolia IdentityRegistry.
- **Enhanced Access Control:** a grant that lets Kashf write one text record, `kashf`, on the demo entity's name.

## What worked well

- **Nothing to deploy.** Each name from the beta app already had its own ERC-1967 proxy of PermissionedResolverImpl, with the owner holding the text and data roles and their admin roles.
- **One transaction for a whole agent profile.** The whole agent profile (alias, description, avatar, url, three agent records, the payment preference and an owned account with its consent) went on chain in one `multicall`.
- **A grant scoped to one record key.** `grantSetterRoles(setText(_, "kashf", _), kashf)` maps to resource `keccak256("kashf")` with `ROLE_SET_TEXT` (the resolver's own `decodeSetter`). Kashf's `kashf` write succeeds, and its write to `agent-context` reverts with `EACUnauthorizedAccountRoles`. `hasRoles(keccak256("kashf"), ROLE_SET_TEXT, kashf)` is a clean "grant active" check. This is exactly the shape a third-party service needs: write one record, never the profile.
- **Reading without knowing the resolver.** `findResolver` then `resolve(name, text/data(node, key))` through UniversalResolverV2 read everything back.
- **The specs come with vectors.** We checked our code against the ENSIP-28 Consent type hash, the mainnet and Sepolia domain separators, the ERC-7930 examples and the ENSIP-31 62-byte record, all as unit tests. That caught mistakes before anything went on chain.
- **Hedera accounts fit ENSIP-28** when they are created with their key-derived EVM alias. A consent replayed against another name fails (`signature mismatch`), as it should.
- **ENSIP-31 fits Hedera tokens.** HTS tokens have long-zero EVM addresses, so USDC on Hedera encodes as an ordinary ERC-7930 address on chain 295.

## What hurt (specifics)

1. **An EAC grant's resource is the record key alone, not the name.** The `kashf` grant covers that key on every name the resolver serves. It is safe only because each beta-app name has its own resolver, and nothing in the docs warns a service that shares a resolver across names. We also found that the name inside the encoded setter is ignored; only the selector and the key matter. Ask: document this on the PermissionedResolver page, or allow a grant scoped to one node.
2. **ENSIP-28 is EVM-only.** A Hedera account can be listed only through its key-derived EVM alias. Accounts created without one, ED25519 accounts, and hollow accounts (no key until their first transaction) cannot sign a consent. Ask: a way to list non-EVM account formats (for Hedera, the native `0.0.x` ID with an ED25519 or ECDSA signature).
3. **ERC-1271 versus ecrecover on non-EVM-native chains.** Hedera's JSON-RPC relay returns empty code for these accounts, so verification takes the ecrecover path. The draft does not say what a verifier should do on a chain where the contract-code check does not mean what it means on Ethereum. A sentence in ENSIP-28 would help.
4. **Stale reads after a grant.** The public Sepolia RPC is load-balanced. Right after the grant, Kashf's first write was estimated on a backend that had not seen the grant block yet, and it reverted at estimation with `EACUnauthorizedAccountRoles`. Waiting two confirmations fixed it. Worth a note in the EAC docs: an access-control error right after a grant can be a stale node.
5. **Proof lifetime.** ENSIP-28 proofs may last at most two years. We sign for one and re-sign when less than 30 days remain, so an agent's books do not silently lose an account. Guidance on renewal would help implementers converge.
6. **Mainnet timing.** ENSv2 is fully on Sepolia, while on mainnet ENSv1 still serves names. A team that wants "the same records on mainnet" has to build twice or wait.
7. **Drafts move.** ENSIP-25, 26, 28 and 31 are drafts, so every record key and encoding is pinned to the version we read, and we say "implements draft ENSIP-…" everywhere.
