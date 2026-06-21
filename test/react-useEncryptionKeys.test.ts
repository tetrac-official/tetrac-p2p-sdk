// @vitest-environment jsdom
/**
 * React-layer tests for useEncryptionKeys (renders in jsdom).
 *
 * Covers the derivation lifecycle the Node suite can't reach: signature ->
 * identity, the unready/no-address state, error surfacing when the wallet
 * declines, re-derivation on address change, and the signMessage-in-a-ref
 * behavior (a wallet adapter re-creating signMessage must NOT re-trigger signing).
 *
 * WHY the KDF is mocked: the real deriveEncryptionKeypair uses WebCrypto
 * SubtleCrypto + tweetnacl, and under vitest's jsdom those run in a different
 * realm than the test body — tweetnacl's strict `instanceof Uint8Array` check
 * then rejects cross-realm typed arrays. The KDF is fully covered by the Node
 * suite (crypto.test.ts, crypto-env.test.ts); here we mock ONLY
 * deriveEncryptionKeypair with a deterministic, dependency-free fake so the test
 * exercises HOOK behavior. It still awaits signMessage, so the wallet-decline and
 * call-count assertions exercise the real hook control flow. Wallets are local
 * trivial stubs (signMessage returns a plain Uint8Array — no tweetnacl).
 */

import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../src/crypto.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/crypto.js")>();
  return {
    ...actual,
    deriveEncryptionKeypair: async (
      address: string,
      signMessage: (m: Uint8Array) => Promise<Uint8Array>,
      context: string = actual.DEFAULT_KEY_DERIVATION_CONTEXT,
    ) => {
      await signMessage(new TextEncoder().encode(`${context}:${address}`)); // exercise the wallet path
      // Deterministic per-address fake keypair (32-byte arrays); no tweetnacl/webcrypto.
      const publicKey = new Uint8Array(32);
      for (let i = 0; i < address.length; i++) {
        publicKey[i % 32] = (publicKey[i % 32]! + address.charCodeAt(i)) & 0xff;
      }
      return { publicKey, secretKey: new Uint8Array(32) };
    },
  };
});

const { cleanup, renderHook, waitFor } = await import("@testing-library/react");
const { useEncryptionKeys } = await import("../src/react/useEncryptionKeys.js");
const { toBase64 } = await import("../src/crypto.js");

type SignMessage = (m: Uint8Array) => Promise<Uint8Array>;
const trivialSign: SignMessage = async () => new Uint8Array(64);

afterEach(() => cleanup());

describe("useEncryptionKeys", () => {
  it("derives an identity from a wallet signature", async () => {
    const { result } = renderHook(() =>
      useEncryptionKeys({ address: "Wallet-11", signMessage: trivialSign }),
    );

    expect(result.current.ready).toBe(false); // nothing before the effect resolves
    await waitFor(() => expect(result.current.ready).toBe(true));

    expect(result.current.identity?.address).toBe("Wallet-11");
    expect(result.current.keypair?.publicKey.length).toBe(32);
    expect(result.current.keypair?.secretKey.length).toBe(32);
    expect(result.current.error).toBeNull();
    expect(result.current.loading).toBe(false);
  });

  it("stays unready until an address is provided", () => {
    const { result } = renderHook(() =>
      useEncryptionKeys({ address: null, signMessage: trivialSign }),
    );
    expect(result.current.ready).toBe(false);
    expect(result.current.identity).toBeNull();
    expect(result.current.keypair).toBeNull();
  });

  it("surfaces an error when signMessage rejects (user declines)", async () => {
    const signMessage: SignMessage = async () => {
      throw new Error("user rejected signature");
    };
    const { result } = renderHook(() =>
      useEncryptionKeys({ address: "Wallet-1111", signMessage }),
    );

    await waitFor(() => expect(result.current.error).not.toBeNull());
    expect(result.current.error?.message).toMatch(/user rejected/);
    expect(result.current.ready).toBe(false);
    expect(result.current.keypair).toBeNull();
  });

  it("re-derives when the address changes", async () => {
    const { result, rerender } = renderHook(
      ({ address }: { address: string }) =>
        useEncryptionKeys({ address, signMessage: trivialSign }),
      { initialProps: { address: "Wallet-11" } },
    );

    await waitFor(() => expect(result.current.ready).toBe(true));
    const pub1 = toBase64(result.current.keypair!.publicKey);

    rerender({ address: "Wallet-12" });
    await waitFor(() => expect(result.current.identity?.address).toBe("Wallet-12"));
    const pub2 = toBase64(result.current.keypair!.publicKey);

    expect(pub2).not.toBe(pub1);
  });

  it("does not re-sign when only signMessage identity changes (kept in a ref)", async () => {
    const signA = vi.fn(trivialSign);
    const { result, rerender } = renderHook(
      ({ signMessage }: { signMessage: SignMessage }) =>
        useEncryptionKeys({ address: "Wallet-13", signMessage }),
      { initialProps: { signMessage: signA as unknown as SignMessage } },
    );

    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(signA).toHaveBeenCalledTimes(1);

    // Wallet adapters often re-create signMessage between renders — that must NOT re-derive.
    const signB = vi.fn(trivialSign);
    rerender({ signMessage: signB as unknown as SignMessage });
    await waitFor(() => expect(result.current.ready).toBe(true));

    expect(signB).not.toHaveBeenCalled();
    expect(signA).toHaveBeenCalledTimes(1);
  });
});
