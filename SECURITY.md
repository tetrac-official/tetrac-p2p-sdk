# Security Policy

`@tetrac/p2p-sdk` is a transport-agnostic, end-to-end encrypted messaging SDK built on
NaCl Box (X25519-XSalsa20-Poly1305). We take its security seriously and welcome responsible
disclosure of vulnerabilities.

## Supported Versions

| Version | Supported          | Notes                          |
|---------|--------------------|--------------------------------|
| 0.1.x   | :white_check_mark: | Current release line.          |
| < 0.1.0 | :x:                | Pre-release; not supported.    |

Security fixes are released on the latest `0.1.x` line. We recommend always running the most
recent published version.

## Reporting a Vulnerability

**Please do not open a public GitHub issue, pull request, or discussion for a security
vulnerability.** Public disclosure before a fix is available puts users at risk.

Preferred private channel — **GitHub Security Advisories**:

- https://github.com/tetrac-official/tetrac-p2p-sdk/security/advisories/new

This lets us collaborate privately on a fix and coordinate disclosure. If you cannot use GitHub
Security Advisories, you may instead email:

- **tradingtoolcrypto@protonmail.com**

When reporting, please include as much of the following as you can:

- A description of the issue and its security impact.
- The affected version(s) and component (e.g. `src/crypto.ts`, the wire format, `P2PChatClient`).
- Steps to reproduce, a proof of concept, or a failing test.
- Any suggested remediation.

### What to expect

- **Acknowledgement:** we aim to acknowledge your report within **5 business days** (best effort).
- **Coordinated disclosure:** we will work with you on a fix and a disclosure timeline, and ask
  that you keep the report private until a patched version is published and users have a reasonable
  window to upgrade. We are happy to credit reporters who wish to be acknowledged.

## Security Model & Known Limitations

For the full, authoritative description, see the README:
[Security & known limitations](./README.md#security--known-limitations).

**What the crypto provides.** NaCl Box (X25519 key agreement, XSalsa20 encryption, Poly1305 MAC)
gives **confidentiality and integrity** against eavesdroppers: an adversary with full transport
access and both parties' public keys cannot read message contents, and any tampering causes
decryption to fail (returns `null`). Nonces are 24 random bytes; secret keys are derived on demand
from a wallet signature and held only in memory.

**What v0.1.0 does NOT provide.** This is an audited baseline that intentionally defers several
hardening items. Known, accepted limitations (deferred to the v0.2 hardening release H-1..H-6):

| ID  | Severity | Limitation |
|-----|----------|------------|
| W-1 | P0 | **No forward secrecy.** One static keypair per wallet; a key leak decrypts all past and future messages. |
| W-2 | P0 | **No key rotation.** The same keypair is used for the life of the wallet. |
| W-3 | P1 | **Plaintext fallback.** Messages sent before the peer's key is known go out as readable `PLAIN:`. Disable with `allowPlaintextFallback: false`. |
| W-4 | P1 | **No memory zeroing.** Secret keys are not wiped from memory on unmount/lock. |
| W-5 | P2 | **SHA-256 KDF**, not HKDF — no domain separation or salt. |
| W-6 | P2 | **Peer-key cache has no TTL** (cleared only when a new `P2PChatClient` is created). |

These are tracked for the **v0.2 hardening release**: per-chat ephemeral session keys for PFS
(H-1), memory zeroing (H-2), HKDF (H-3), cache TTL (H-4), nonce counters / replay detection (H-5),
and per-message ratcheting (H-6).

**Transport trust boundary (MITM).** Key exchange trusts your transport. `P2PChatClient` adopts the
most recent `PUBKEY:` published by a sender other than itself. If your transport does not guarantee
that only the two intended participants can post (a 2-party on-chain PDA does; a permissive
relay/REST backend may not), a third party could publish a `PUBKEY:` and be adopted as the peer — a
man-in-the-middle. **Mitigation:** pin the expected peer so only that sender's key is trusted:

```ts
new P2PChatClient({ transport, identity, peerAddress: peerWalletAddress });
// React: useE2EChat({ transport, identity, chatId, peer: peerWalletAddress })
```

Pinning is strongly recommended unless your transport already enforces participants.

## Scope

**In scope** (handled by this SDK):

- The cryptographic implementation (`src/crypto.ts`): key derivation, encryption/decryption, MAC
  verification, nonce handling.
- The wire format and protocol helpers (`PUBKEY:` / `ENC:` / `PLAIN:`) in `src/protocol.ts`.
- Orchestration in `src/client.ts` (`P2PChatClient`): key exchange, peer-key adoption/pinning,
  send/fetch/decrypt flow.
- The React hooks in `src/react/` (`useEncryptionKeys`, `useE2EChat`).

**Out of scope:**

- **The consuming application's `Transport` implementation.** The transport is supplied by you; its
  access control, authentication, and availability are your responsibility (see the transport trust
  boundary above).
- **The reference adapter in `examples/`** (e.g. `examples/solana-transport.ts`). It is documentation
  only and is **not** part of the published package.
- Vulnerabilities in third-party dependencies (please report those upstream), and issues that
  require a compromised host, wallet, or local environment already under attacker control.

## Important Caveat

**Do not rely on this version where forward secrecy is required.** v0.1.0 uses one static keypair
per wallet (W-1, W-2): if that key is ever compromised, all past and future messages encrypted to it
can be decrypted. If your threat model requires forward secrecy or key rotation today, wait for the
v0.2 hardening release or use a different solution.
