/**
 * Extra coverage for src/crypto.ts and src/client.ts that the existing suite
 * (crypto.test.ts / client.test.ts / eve-spy.test.ts) does not exercise:
 *
 *  crypto.ts
 *   - decryptMessage try/catch: malformed base64 in nonce/cipher -> null
 *   - decryptMessage wrong part-count and non-"ENC:" input -> null
 *   - toBase64/fromBase64 round-trip on empty + 0xFF bytes
 *   - REGRESSION: deriveEncryptionKeypair hashes exactly the signature bytes
 *     even when signMessage returns a subarray VIEW into a larger ArrayBuffer
 *     (the normalizeBytes fix).
 *
 *  client.ts
 *   - getPeerKey ignores a PUBKEY whose decoded key length !== 32
 *   - clearPeerKeyCache / getPeerKey({force:true}) re-reads the transport
 *   - getNextMessageIndex uses a transport-provided override when present
 *   - ensureChat calls createChat when implemented and the chat is empty
 *   - scanLimit bounds the peer-key scan
 */

import { describe, it, expect } from "vitest";
import { deriveEncryptionKeypair, decryptMessage, toBase64, fromBase64 } from "../src/crypto.js";
import { formatPubkeyMessage } from "../src/protocol.js";
import { P2PChatClient } from "../src/client.js";
import type { Transport, RawMessage, SendMessageArgs } from "../src/transport.js";
import { makeWallet, makeIdentity, makePair } from "./helpers.js";

const CHAT = "chat-extra";

// ============================================================================
// crypto.ts — decryptMessage failure branches
// ============================================================================

describe("decryptMessage failure branches", () => {
  const pub = new Uint8Array(32);
  const sec = new Uint8Array(32);

  it("returns null for non-ENC: input", () => {
    expect(decryptMessage("PUBKEY:abc", pub, sec)).toBeNull();
    expect(decryptMessage("PLAIN:hello", pub, sec)).toBeNull();
    expect(decryptMessage("", pub, sec)).toBeNull();
    expect(decryptMessage("random text", pub, sec)).toBeNull();
  });

  it("returns null for the wrong number of ':'-separated parts", () => {
    expect(decryptMessage("ENC:onlyonepart", pub, sec)).toBeNull(); // 2 parts
    expect(decryptMessage("ENC:a:b:c", pub, sec)).toBeNull(); // 4 parts
    expect(decryptMessage("ENC:", pub, sec)).toBeNull(); // 2 parts (empty tail)
  });

  it("returns null for malformed base64 in nonce/cipher (exercises try/catch)", () => {
    // Valid 3-part shape so it passes the part-count gate and reaches fromBase64
    // + nacl.box.open. nacl.box.open returns null for an undersized/garbage
    // nonce or ciphertext, and any decode/length throw is caught -> null.
    expect(decryptMessage("ENC:!!!:@@@", pub, sec)).toBeNull();
    expect(decryptMessage("ENC:notbase64!:alsobad@", pub, sec)).toBeNull();
    expect(
      decryptMessage(`ENC:${toBase64(new Uint8Array(3))}:${toBase64(new Uint8Array(3))}`, pub, sec),
    ).toBeNull();
  });
});

// ============================================================================
// crypto.ts — base64 round-trips
// ============================================================================

describe("toBase64 / fromBase64 round-trips", () => {
  it("round-trips empty bytes", () => {
    expect(toBase64(new Uint8Array(0))).toBe("");
    expect(Array.from(fromBase64(""))).toEqual([]);
    expect(Array.from(fromBase64(toBase64(new Uint8Array(0))))).toEqual([]);
  });

  it("round-trips a buffer of all-0xFF bytes", () => {
    const bytes = new Uint8Array(40).fill(0xff);
    expect(Array.from(fromBase64(toBase64(bytes)))).toEqual(Array.from(bytes));
  });

  it("round-trips a mix including 0x00 and 0xFF", () => {
    const bytes = new Uint8Array([0x00, 0xff, 0x00, 0xff, 0x80, 0x7f, 0x01]);
    expect(Array.from(fromBase64(toBase64(bytes)))).toEqual(Array.from(bytes));
  });
});

// ============================================================================
// crypto.ts — normalizeBytes regression (subarray-view signature)
// ============================================================================

describe("deriveEncryptionKeypair normalizeBytes regression", () => {
  it("hashes exactly the signature bytes even when signMessage returns a subarray VIEW", async () => {
    const w = makeWallet(11);

    // Capture the exact signature bytes the wallet produces for the derivation
    // message, as an exact-length copy.
    let captured: Uint8Array | null = null;
    const captureSign = async (msg: Uint8Array): Promise<Uint8Array> => {
      const sig = await w.signMessage(msg);
      captured = Uint8Array.from(sig); // exact-length copy of the 64 sig bytes
      return sig;
    };
    const keyFromCopy = await deriveEncryptionKeypair(w.address, captureSign);
    expect(captured).not.toBeNull();
    expect(captured!.length).toBe(64);

    // A wallet that returns the SAME signature bytes, but as a 64-byte VIEW
    // sitting at a non-zero offset inside a larger (padded) ArrayBuffer. A naive
    // implementation hashing `signature.buffer` would fold in the 200-byte
    // backing buffer and derive a DIFFERENT key. normalizeBytes (.slice()) must
    // make this identical to the exact-copy derivation.
    const viewSign = async (_msg: Uint8Array): Promise<Uint8Array> => {
      const big = new Uint8Array(200);
      big.fill(0xaa); // non-zero padding around the signature
      const offset = 64;
      big.set(captured!, offset);
      const view = new Uint8Array(big.buffer, offset, 64);
      expect(view.byteOffset).toBe(offset);
      expect(view.buffer.byteLength).toBe(200);
      expect(view.length).toBe(64);
      return view;
    };
    const keyFromView = await deriveEncryptionKeypair(w.address, viewSign);

    expect(toBase64(keyFromView.secretKey)).toBe(toBase64(keyFromCopy.secretKey));
    expect(toBase64(keyFromView.publicKey)).toBe(toBase64(keyFromCopy.publicKey));
  });
});

// ============================================================================
// client.ts — getPeerKey rejects a bad-length PUBKEY
// ============================================================================

describe("getPeerKey length guard", () => {
  it("ignores a PUBKEY whose decoded key length !== 32", async () => {
    const aliceId = await makeIdentity(1);
    const bobId = await makeIdentity(2);

    // A transport pre-seeded with a single, bad-length PUBKEY from Bob.
    const badKey = new Uint8Array(16).fill(9); // 16 bytes, NOT 32
    const seeded: RawMessage[] = [
      { messageIndex: 0, sender: bobId.address, content: formatPubkeyMessage(badKey) },
    ];
    const transport = new ArrayTransport(aliceId.address, seeded);

    const alice = new P2PChatClient({ transport, identity: aliceId });
    const resolved = await alice.getPeerKey(CHAT);
    expect(resolved).toBeNull(); // bad-length key was NOT adopted
  });

  it("adopts a valid 32-byte key but ignores a later bad-length one", async () => {
    const aliceId = await makeIdentity(1);
    const bobId = await makeIdentity(2);

    const goodWire = formatPubkeyMessage(bobId.keypair.publicKey); // 32 bytes
    const badWire = formatPubkeyMessage(new Uint8Array(31).fill(7)); // 31 bytes
    const seeded: RawMessage[] = [
      { messageIndex: 0, sender: bobId.address, content: goodWire },
      { messageIndex: 1, sender: bobId.address, content: badWire }, // later, but invalid
    ];
    const transport = new ArrayTransport(aliceId.address, seeded);

    const alice = new P2PChatClient({ transport, identity: aliceId });
    const resolved = await alice.getPeerKey(CHAT);
    // most-recent-wins only counts VALID keys -> stays on the good 32-byte key.
    expect(Array.from(resolved!)).toEqual(Array.from(bobId.keypair.publicKey));
  });
});

// ============================================================================
// client.ts — cache invalidation / re-scan
// ============================================================================

describe("peer-key cache invalidation", () => {
  it("clearPeerKeyCache forces getPeerKey to re-read the transport", async () => {
    const aliceId = await makeIdentity(1);
    const bobId = await makeIdentity(2);
    const transport = new ArrayTransport(aliceId.address, []);
    const alice = new P2PChatClient({ transport, identity: aliceId });

    // Empty -> null, nothing cached.
    expect(await alice.getPeerKey(CHAT)).toBeNull();

    // Bob publishes after the first (cache-miss) scan.
    transport.push({
      messageIndex: 0,
      sender: bobId.address,
      content: formatPubkeyMessage(bobId.keypair.publicKey),
    });

    // Without clearing, the previous (null) result was never cached, so a fresh
    // scan still finds the key — but to make the re-scan path explicit, clear first.
    alice.clearPeerKeyCache(CHAT);
    const resolved = await alice.getPeerKey(CHAT);
    expect(Array.from(resolved!)).toEqual(Array.from(bobId.keypair.publicKey));
  });

  it("getPeerKey({force:true}) re-reads even when a value is cached", async () => {
    const aliceId = await makeIdentity(1);
    const bobId = await makeIdentity(2);
    const charlieId = await makeIdentity(3);
    const transport = new ArrayTransport(aliceId.address, [
      {
        messageIndex: 0,
        sender: bobId.address,
        content: formatPubkeyMessage(bobId.keypair.publicKey),
      },
    ]);
    const alice = new P2PChatClient({ transport, identity: aliceId });

    const first = await alice.getPeerKey(CHAT);
    expect(Array.from(first!)).toEqual(Array.from(bobId.keypair.publicKey));

    // A new, later, valid key appears. Cached call still returns the old one.
    transport.push({
      messageIndex: 1,
      sender: charlieId.address,
      content: formatPubkeyMessage(charlieId.keypair.publicKey),
    });
    const cached = await alice.getPeerKey(CHAT);
    expect(cached).toBe(first); // identical cached reference

    // force:true re-scans -> most-recent-wins picks Charlie's key.
    const forced = await alice.getPeerKey(CHAT, { force: true });
    expect(Array.from(forced!)).toEqual(Array.from(charlieId.keypair.publicKey));
  });
});

// ============================================================================
// client.ts — getNextMessageIndex transport override
// ============================================================================

describe("getNextMessageIndex", () => {
  it("uses the transport-provided override when present", async () => {
    const aliceId = await makeIdentity(1);
    let called = 0;
    const transport: Transport = {
      async sendMessage() {
        return { id: "x" };
      },
      async getMessages() {
        // If the override is (wrongly) bypassed, the default would compute 0 here.
        return [{ messageIndex: 0, sender: "someone", content: "PLAIN:a" }];
      },
      async getNextMessageIndex() {
        called++;
        return 4242;
      },
    };
    const alice = new P2PChatClient({ transport, identity: aliceId });
    expect(await alice.getNextMessageIndex(CHAT)).toBe(4242);
    expect(called).toBe(1);
  });

  it("falls back to max(index)+1 when no override is implemented", async () => {
    const aliceId = await makeIdentity(1);
    const transport = new ArrayTransport(aliceId.address, [
      { messageIndex: 0, sender: "a", content: "PLAIN:x" },
      { messageIndex: 5, sender: "b", content: "PLAIN:y" }, // gap -> max is 5
    ]);
    const alice = new P2PChatClient({ transport, identity: aliceId });
    expect(await alice.getNextMessageIndex(CHAT)).toBe(6);
  });

  it("returns 0 for an empty chat (default path)", async () => {
    const aliceId = await makeIdentity(1);
    const transport = new ArrayTransport(aliceId.address, []);
    const alice = new P2PChatClient({ transport, identity: aliceId });
    expect(await alice.getNextMessageIndex(CHAT)).toBe(0);
  });
});

// ============================================================================
// client.ts — ensureChat calls createChat
// ============================================================================

describe("ensureChat createChat behaviour", () => {
  it("calls createChat when the transport implements it AND the chat is empty", async () => {
    const aliceId = await makeIdentity(1);
    const transport = new RecordingTransport(aliceId.address);

    await new P2PChatClient({ transport, identity: aliceId }).ensureChat(CHAT, "bob-address");

    expect(transport.createChatCalls).toEqual([{ chatId: CHAT, peer: "bob-address" }]);
    // ensureChat also publishes our key after creating the chat.
    expect(transport.sent.some((s) => s.content.startsWith("PUBKEY:"))).toBe(true);
  });

  it("does NOT call createChat when the chat already has messages", async () => {
    const aliceId = await makeIdentity(1);
    const bobId = await makeIdentity(2);
    const transport = new RecordingTransport(aliceId.address);
    // Pre-seed a message so the chat is non-empty.
    transport.seed({
      messageIndex: 0,
      sender: bobId.address,
      content: formatPubkeyMessage(bobId.keypair.publicKey),
    });

    await new P2PChatClient({ transport, identity: aliceId }).ensureChat(CHAT, "bob-address");
    expect(transport.createChatCalls).toEqual([]); // not created (already populated)
  });

  it("does NOT call createChat when peer is omitted", async () => {
    const aliceId = await makeIdentity(1);
    const transport = new RecordingTransport(aliceId.address);
    await new P2PChatClient({ transport, identity: aliceId }).ensureChat(CHAT); // no peer
    expect(transport.createChatCalls).toEqual([]);
  });

  it("is a no-op for createChat on a transport that does not implement it", async () => {
    // makePair uses InMemoryTransport, which has no createChat — ensureChat must
    // still succeed and publish the key.
    const { alice, bobId } = await makePair();
    await alice.ensureChat(CHAT, bobId.address);
    expect(await alice.hasPublishedMyKey(CHAT)).toBe(true);
  });
});

// ============================================================================
// client.ts — scanLimit bounds the scan
// ============================================================================

describe("scanLimit", () => {
  it("only scans the first `scanLimit` messages when locating the peer key", async () => {
    const aliceId = await makeIdentity(1);
    const bobId = await makeIdentity(2);

    // 3 filler messages (no usable PUBKEY) followed by Bob's real key at index 3.
    const seeded: RawMessage[] = [
      { messageIndex: 0, sender: bobId.address, content: "PLAIN:noise0" },
      { messageIndex: 1, sender: bobId.address, content: "PLAIN:noise1" },
      { messageIndex: 2, sender: bobId.address, content: "PLAIN:noise2" },
      {
        messageIndex: 3,
        sender: bobId.address,
        content: formatPubkeyMessage(bobId.keypair.publicKey),
      },
    ];
    const transport = new ArrayTransport(aliceId.address, seeded);

    // scanLimit 3 stops before index 3 -> the key is out of range -> null.
    const limited = new P2PChatClient({ transport, identity: aliceId, scanLimit: 3 });
    expect(await limited.getPeerKey(CHAT)).toBeNull();

    // scanLimit 4 includes index 3 -> the key is found.
    const wide = new P2PChatClient({ transport, identity: aliceId, scanLimit: 4 });
    const resolved = await wide.getPeerKey(CHAT);
    expect(Array.from(resolved!)).toEqual(Array.from(bobId.keypair.publicKey));
  });
});

// ============================================================================
// Tiny inline Transport stubs
// ============================================================================

/** Minimal Transport backed by a flat in-memory array (single sender). */
class ArrayTransport implements Transport {
  private readonly store: RawMessage[];
  constructor(
    private readonly sender: string,
    seeded: RawMessage[],
  ) {
    this.store = [...seeded];
  }
  push(m: RawMessage): void {
    this.store.push(m);
    this.store.sort((a, b) => a.messageIndex - b.messageIndex);
  }
  async sendMessage(args: SendMessageArgs): Promise<{ id: string }> {
    this.push({ messageIndex: args.messageIndex, sender: this.sender, content: args.content });
    return { id: `arr-${args.messageIndex}` };
  }
  async getMessages(): Promise<RawMessage[]> {
    return this.store.map((m) => ({ ...m }));
  }
}

/** Transport that records createChat + sendMessage calls for assertions. */
class RecordingTransport implements Transport {
  readonly createChatCalls: { chatId: string; peer: string }[] = [];
  readonly sent: SendMessageArgs[] = [];
  private readonly store: RawMessage[] = [];
  constructor(private readonly sender: string) {}
  seed(m: RawMessage): void {
    this.store.push(m);
  }
  async createChat(args: { chatId: string; peer: string }): Promise<{ id: string }> {
    this.createChatCalls.push(args);
    return { id: `chat-${args.chatId}` };
  }
  async sendMessage(args: SendMessageArgs): Promise<{ id: string }> {
    this.sent.push(args);
    this.store.push({
      messageIndex: args.messageIndex,
      sender: this.sender,
      content: args.content,
    });
    return { id: `rec-${args.messageIndex}` };
  }
  async getMessages(): Promise<RawMessage[]> {
    return this.store.map((m) => ({ ...m }));
  }
}
