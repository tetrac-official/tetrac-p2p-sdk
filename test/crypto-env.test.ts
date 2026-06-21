/**
 * Environment-dependent crypto tests that the Node-default suite can't reach.
 *
 * `getSubtle()` branches on `globalThis.crypto` at call time, so the
 * unavailable-SubtleCrypto error path is reachable by stubbing it. We also
 * assert nonce uniqueness (no nonce reuse across encryptions of identical
 * plaintext) — the property the eavesdropper test relies on but never asserts
 * directly. No jsdom / extra deps required.
 *
 * NOTE on the browser base64 fallback: `toBase64`/`fromBase64` branch on a
 * module-level `hasBuffer` const, so exercising the `btoa`/`atob` path requires
 * re-importing the module with `globalThis.Buffer` removed. That cannot be done
 * in-process under vitest — its worker RPC serializes with `Buffer`, so stubbing
 * `Buffer` to `undefined` across the dynamic `import()` kills the worker channel.
 * That branch is covered by `test/browser-base64.test.ts`, which runs the built
 * bundle in a clean child process (and skips if `dist/` hasn't been built).
 */

import { describe, it, expect, vi } from "vitest";
import { encryptMessage, deriveEncryptionKeypair } from "../src/crypto.js";
import { makeWallet, makeIdentity } from "./helpers.js";

describe("SubtleCrypto availability", () => {
  it("deriveEncryptionKeypair rejects with a clear error when SubtleCrypto is missing", async () => {
    // Stub crypto to LACK `subtle` while keeping getRandomValues/randomUUID so
    // vitest's own worker RPC keeps functioning.
    const real = globalThis.crypto;
    vi.stubGlobal("crypto", {
      getRandomValues: (a: Uint8Array) => real.getRandomValues(a),
      randomUUID: () => real.randomUUID(),
      subtle: undefined,
    });
    try {
      const w = makeWallet(5);
      await expect(deriveEncryptionKeypair(w.address, w.signMessage)).rejects.toThrow(
        /SubtleCrypto is unavailable/,
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("nonce uniqueness", () => {
  it("uses a fresh random nonce per encryption (no nonce reuse for identical plaintext)", async () => {
    const a = await makeIdentity(1);
    const b = await makeIdentity(2);

    const nonces = new Set<string>();
    const ciphers = new Set<string>();
    for (let i = 0; i < 100; i++) {
      const wire = encryptMessage("identical plaintext", a.keypair.secretKey, b.keypair.publicKey);
      const [, nonce, cipher] = wire.split(":");
      nonces.add(nonce!);
      ciphers.add(cipher!); // distinct nonce => distinct ciphertext for the same message
    }
    expect(nonces.size).toBe(100);
    expect(ciphers.size).toBe(100);
  });
});
