/**
 * Smoke test for the BUILT bundle (dist/). Guards two fragile, documented build
 * invariants that the source tests can't see:
 *
 *  1. The React entry must carry the `"use client"` directive. esbuild strips
 *     module directives when bundling, so tsup re-adds it in an `onSuccess` hook
 *     (the esbuild-plugin-preserve-directives plugin did not work here). If that
 *     regresses, React Server Component / Next.js consumers get cryptic errors.
 *  2. The framework-neutral core entry must NOT carry a client directive, and
 *     both entries must expose their documented exports.
 *
 * Skips automatically if `dist/` hasn't been built (run `npm run build` first).
 */

import { describe, it, expect } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const dist = (p: string) => resolve(process.cwd(), "dist", p);
const built =
  existsSync(dist("index.js")) &&
  existsSync(dist("react/index.js")) &&
  existsSync(dist("react/index.cjs"));

const head = (p: string) => readFileSync(dist(p), "utf8").trimStart().slice(0, 16);

describe.skipIf(!built)("built bundle (dist/)", () => {
  it('react entry carries the "use client" directive (esm + cjs)', () => {
    expect(head("react/index.js").startsWith('"use client"')).toBe(true);
    expect(head("react/index.cjs").startsWith('"use client"')).toBe(true);
  });

  it("core entry stays framework-neutral (no client directive)", () => {
    expect(head("index.js").startsWith('"use client"')).toBe(false);
    expect(head("index.cjs").startsWith('"use client"')).toBe(false);
  });

  it("core entry exposes its documented exports", async () => {
    const core = await import(pathToFileURL(dist("index.js")).href);
    for (const name of [
      "deriveEncryptionKeypair",
      "encryptMessage",
      "decryptMessage",
      "toBase64",
      "fromBase64",
      "P2PChatClient",
      "InMemoryTransport",
      "formatPubkeyMessage",
      "parsePubkeyMessage",
      "DEFAULT_KEY_DERIVATION_CONTEXT",
    ]) {
      expect(core[name], `missing core export: ${name}`).toBeDefined();
    }
  });

  it("react entry exposes its documented hooks", async () => {
    const react = await import(pathToFileURL(dist("react/index.js")).href);
    expect(typeof react.useEncryptionKeys).toBe("function");
    expect(typeof react.useE2EChat).toBe("function");
  });
});
