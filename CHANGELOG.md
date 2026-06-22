# Changelog

All notable changes to `@tetrac/p2p-sdk` are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project
adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.1.2] - 2026-06-22

### Removed

- **BREAKING: dropped `isPayment` / `paymentAmount` from the `Transport` contract.** These optional
  fields are gone from `RawMessage`, `SendMessageArgs`, and `DecodedMessage`, and the
  `InMemoryTransport` / `P2PChatClient` no longer pass them through. The SDK is payment-agnostic — a
  transport moves only opaque `content` strings — so app-specific payment metadata never belonged in
  its public types. Apps that need payment state should carry it in their own layer; recording it on
  a public chain also de-anonymizes otherwise-private off-chain transfers. The reference
  `examples/solana-transport.ts` and the README `Transport` snippet were updated to match.

## [0.1.1] - 2026-06-21

_No changes to the shipped crypto, wire format, or public API since 0.1.0 — tooling, docs, and tests only._

### Added

- `SECURITY.md` security policy: vulnerability-reporting process, supported versions, and the
  v0.1.0 security model / known limitations (W-1..W-6).
- Security audit report at `audit/v0.1.0.md`.
- npm version / MIT license / TypeScript types badges in the README.
- Expanded automated tests: wire-format protocol, client edge cases, environment-dependent crypto
  (SubtleCrypto-unavailable, nonce uniqueness), the browser base64 fallback, React hooks
  (`useEncryptionKeys`, `useE2EChat`), and a built-bundle smoke test.
- Code-coverage tooling: `@vitest/coverage-v8`, a `test:coverage` script, and regression thresholds.
- ESLint (flat config: type-aware typescript-eslint + react-hooks) and Prettier, with
  `lint` / `lint:fix` / `format` / `format:check` scripts.
- `CLAUDE.md` working rules for contributors / AI agents.

### Fixed

- `useE2EChat`: the effect's fire-and-forget async IIFE is now explicitly marked `void`
  (no runtime behavior change; satisfies `no-floating-promises`).

### Changed

- README: removed the npm-downloads and bundlephobia badges (both require a published, indexed
  package); the license and types badges are now static so they render pre-publish.

## [0.1.0] - 2026-06-21

### Added

- Initial release — transport-agnostic peer-to-peer end-to-end encrypted messaging.
- NaCl Box (X25519-XSalsa20-Poly1305) crypto: `deriveEncryptionKeypair`, `encryptMessage`,
  `decryptMessage`, and universal base64 helpers (`toBase64` / `fromBase64`).
- `PUBKEY:` / `ENC:` / `PLAIN:` wire-format protocol helpers.
- `P2PChatClient` orchestration: key exchange, optional `peerAddress` pinning (MITM mitigation),
  and configurable plaintext fallback.
- Pluggable `Transport` interface and an `InMemoryTransport` for tests/demos.
- React entry `@tetrac/p2p-sdk/react`: `useEncryptionKeys`, `useE2EChat`.
- Reference Solana transport adapter in `examples/` (documentation only — not shipped).

[Unreleased]: https://github.com/tetrac-official/tetrac-p2p-sdk/compare/v0.1.1...HEAD
[0.1.1]: https://github.com/tetrac-official/tetrac-p2p-sdk/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/tetrac-official/tetrac-p2p-sdk/releases/tag/v0.1.0
