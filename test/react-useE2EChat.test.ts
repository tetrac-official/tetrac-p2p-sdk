// @vitest-environment jsdom
/**
 * React-layer tests for useE2EChat (renders in jsdom over InMemoryTransport).
 *
 * Covers: the not-ready state, auto key-publish + send -> ENC: + decrypted view,
 * late peer-key discovery via refresh, live polling pickup, and the
 * fallback-disabled rejection. Alice drives the hook; Bob is a plain
 * P2PChatClient on the same shared in-memory store.
 *
 * The real P2PChatClient, transport, and PUBKEY/ENC/PLAIN protocol run for real
 * here — only crypto.js is mocked (fake KDF + fake passthrough cipher), because
 * the real tweetnacl/WebCrypto path can't run under vitest's jsdom (cross-realm
 * `instanceof Uint8Array`; see react-useEncryptionKeys.test.ts). The genuine
 * cipher + eavesdropper guarantees are covered by the Node suite (crypto.test.ts,
 * client.test.ts, eve-spy.test.ts). Wallets are local trivial stubs (no tweetnacl).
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
      await signMessage(new TextEncoder().encode(`${context}:${address}`));
      const publicKey = new Uint8Array(32);
      for (let i = 0; i < address.length; i++) {
        publicKey[i % 32] = (publicKey[i % 32]! + address.charCodeAt(i)) & 0xff;
      }
      return { publicKey, secretKey: new Uint8Array(32) };
    },
    // Passthrough "cipher": keeps the real ENC: wire shape so the client's
    // classify/decode path is exercised, without invoking tweetnacl.
    encryptMessage: (plaintext: string) =>
      `ENC:${actual.toBase64(new Uint8Array(24))}:${actual.toBase64(new TextEncoder().encode(plaintext))}`,
    decryptMessage: (content: string) => {
      if (!content.startsWith("ENC:")) return null;
      const parts = content.split(":");
      if (parts.length !== 3) return null;
      try {
        return new TextDecoder().decode(actual.fromBase64(parts[2]!));
      } catch {
        return null;
      }
    },
  };
});

const { act, cleanup, renderHook, waitFor } = await import("@testing-library/react");
const { useE2EChat } = await import("../src/react/useE2EChat.js");
const { InMemoryTransport } = await import("../src/memory-transport.js");
const { P2PChatClient } = await import("../src/client.js");
const { deriveEncryptionKeypair } = await import("../src/crypto.js");

afterEach(() => cleanup());

const CHAT = "react-e2e";
const trivialSign = async () => new Uint8Array(64);

async function identity(seed: number) {
  const address = `Wallet-${seed}`;
  return { address, keypair: await deriveEncryptionKeypair(address, trivialSign) };
}

async function twoParties() {
  const aliceId = await identity(1);
  const bobId = await identity(2);
  const aliceT = new InMemoryTransport(aliceId.address);
  const bobT = aliceT.withSender(bobId.address);
  const bob = new P2PChatClient({ transport: bobT, identity: bobId, peerAddress: aliceId.address });
  return { aliceId, bobId, aliceT, bob };
}

describe("useE2EChat", () => {
  it("is not ready without an identity", () => {
    const t = new InMemoryTransport("x");
    const { result } = renderHook(() => useE2EChat({ transport: t, identity: null, chatId: CHAT }));
    expect(result.current.ready).toBe(false);
  });

  it("publishes the caller key, sends an encrypted message, and exposes it decrypted", async () => {
    const { aliceId, bobId, aliceT, bob } = await twoParties();
    await bob.publishMyKey(CHAT); // Bob's key is present so Alice can encrypt

    const { result } = renderHook(() =>
      useE2EChat({
        transport: aliceT,
        identity: aliceId,
        chatId: CHAT,
        peer: bobId.address,
        pollIntervalMs: 0,
      }),
    );

    await waitFor(() => expect(result.current.peerKeyFound).toBe(true));

    await act(async () => {
      await result.current.send("hi bob");
    });

    // Bob reads Alice's message decrypted off the shared transport.
    const bobView = await bob.getMessages(CHAT);
    const fromAlice = bobView.find((m) => m.isEncrypted && m.sender === aliceId.address);
    expect(fromAlice?.decrypted).toBe("hi bob");

    // The hook surfaces the encrypted message in its own list, decrypted.
    await waitFor(() => {
      const mine = result.current.messages.find((m) => m.isEncrypted && m.isMe);
      expect(mine?.decrypted).toBe("hi bob");
    });
  });

  it("finds the peer key on refresh when the peer publishes late", async () => {
    const { aliceId, bobId, aliceT, bob } = await twoParties();

    const { result } = renderHook(() =>
      useE2EChat({
        transport: aliceT,
        identity: aliceId,
        chatId: CHAT,
        peer: bobId.address,
        pollIntervalMs: 0,
      }),
    );
    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(result.current.peerKeyFound).toBe(false);

    await bob.publishMyKey(CHAT); // peer publishes after the hook mounted
    result.current.refresh();
    await waitFor(() => expect(result.current.peerKeyFound).toBe(true));
  });

  it("polls and surfaces a peer's message without a manual refresh", async () => {
    const { aliceId, bobId, aliceT, bob } = await twoParties();
    await bob.ensureChat(CHAT, aliceId.address); // bob publishes his key

    const { result } = renderHook(() =>
      useE2EChat({
        transport: aliceT,
        identity: aliceId,
        chatId: CHAT,
        peer: bobId.address,
        pollIntervalMs: 25,
      }),
    );
    await waitFor(() => expect(result.current.peerKeyFound).toBe(true));

    await bob.send(CHAT, "ping from bob"); // arrives between polls

    await waitFor(
      () => {
        const fromBob = result.current.messages.find((m) => m.isEncrypted && !m.isMe);
        expect(fromBob?.decrypted).toBe("ping from bob");
      },
      { timeout: 2000 },
    );
  });

  it("rejects a send when no peer key is known and fallback is disabled", async () => {
    const aliceId = await identity(1);
    const t = new InMemoryTransport(aliceId.address);
    const { result } = renderHook(() =>
      useE2EChat({
        transport: t,
        identity: aliceId,
        chatId: CHAT,
        peer: "BobNeverPublishes",
        pollIntervalMs: 0,
        allowPlaintextFallback: false,
      }),
    );
    await waitFor(() => expect(result.current.ready).toBe(true));
    await expect(result.current.send("nope")).rejects.toThrow(/peer encryption key not found/);
  });
});
