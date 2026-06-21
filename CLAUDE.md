# CLAUDE.md — working rules for `@tetrac/p2p-sdk`

Instructions for Claude Code (and any AI agent) working in this repo. Follow these exactly.

## Hard rules — never do these

- **NEVER publish.** Do not run `npm publish` — **including `npm publish --dry-run`** — ever.
  Publishing is done by the user, manually. If you need to see what would ship, read the `files`
  field in `package.json`, or run `npm pack --dry-run` (read-only) **only after asking**.
- **NEVER bump the version or tag releases.** Do not run `npm version`, edit the `version` field,
  create git tags, or touch the release flow. The user owns versioning.
- **NEVER commit, push, or stage** (`git commit` / `git push` / `git tag` / `git add` for a commit)
  unless explicitly asked. Leave work in the working tree for the user to review.
- **No new runtime `dependencies` without asking.** The SDK is intentionally lean — `tweetnacl` is the
  only runtime dep. devDependencies for tooling/tests are fine to add when justified.
- **No backend/Solana/Anchor dependency.** The SDK is transport-agnostic with zero backend deps. The
  Solana adapter in `examples/` is reference-only (`@ts-nocheck`) and is **not** shipped.
- **Don't "fix" the documented W-1..W-6 limitations.** They're intentional, documented (README,
  `SECURITY.md`, `audit/v0.1.0.md`), and deferred to a future v0.2 hardening release.

## Verify before calling anything done

Keep all of these green:

```bash
npm run build        # tsup -> dist (ESM + CJS + d.ts)
npm test             # vitest (currently 62 tests)
npm run test:coverage # thresholds: statements/functions/lines >= 90, branches >= 85
npm run typecheck    # tsc --noEmit
npm run lint         # eslint (flat config: typescript-eslint type-aware + react-hooks)
npm run format:check # prettier  (use `npm run format` to auto-fix)
```

## What ships

The published tarball is **only** `dist/`, `README.md`, `LICENSE` (the `files` allowlist). Never let
src, tests, secrets, or config into the package. `prepublishOnly` runs `clean && build`, so dist is
rebuilt at publish time by the user.

## Changelog — keep it in sync with the version

`CHANGELOG.md` follows [Keep a Changelog](https://keepachangelog.com/). Two rules:

- **Whenever the `version` field in `package.json` changes** (the user bumps it), add a matching
  `## [x.y.z] - YYYY-MM-DD` section to `CHANGELOG.md` describing what changed in that release — move
  anything already under `## [Unreleased]` into it, and update the compare links at the bottom. Use the
  current date. This is a documentation edit and does **not** violate the "never bump the version" rule
  above (you are reconciling the changelog to a bump the user made, not bumping anything yourself).
- While working **between** releases, record notable user-facing changes under `## [Unreleased]` as you
  go, so the next bump is just a matter of renaming that section.

> Note: this is a convention you follow when editing the repo, not an automated trigger. True
> event-driven automation (fire on every version change) would require a git/npm hook, which is the
> user's call to set up.

## Architecture invariants

- All crypto and the `PUBKEY:`/`ENC:`/`PLAIN:` wire format live in the SDK. A `Transport` only moves
  opaque `content` strings — never inspect or modify them.
- Crypto is the audited **v0.1.0 baseline** (NaCl Box: X25519-XSalsa20-Poly1305).
- React hooks (`@tetrac/p2p-sdk/react`) are **client-only**. The built bundle's `"use client"`
  directive is re-added post-build via the tsup `onSuccess` hook (esbuild strips it) — the
  `test/build-smoke.test.ts` guard exists so this can't silently regress.

## Testing notes (so you don't re-discover these the hard way)

- React hook tests run under jsdom and **must mock `src/crypto.js`** (fake KDF + passthrough cipher).
  Real tweetnacl/WebCrypto can't run under vitest's jsdom — typed arrays cross a realm boundary and
  tweetnacl's `instanceof Uint8Array` check rejects them. The real cipher is covered by the Node suite
  (`crypto.test.ts`, `client.test.ts`, `eve-spy.test.ts`). Don't change `src/` to work around this.
- The browser base64 fallback (`crypto.ts`) and the built-bundle checks run in **child processes**
  and skip automatically if `dist/` hasn't been built.
