import { describe, it, expect } from "vitest";
import {
  isEncryptedMessage,
  isPlaintextMessage,
  isPubkeyMessage,
  formatPubkeyMessage,
} from "../src/protocol.js";
import { P2PChatClient } from "../src/client.js";
import { makePair, makeIdentity } from "./helpers.js";

const CHAT = "chat-1";

describe("P2PChatClient", () => {
  it("exchanges keys and round-trips an encrypted message both ways", async () => {
    const { alice, bob, aliceId, bobId } = await makePair();

    await alice.ensureChat(CHAT, bobId.address);
    await bob.ensureChat(CHAT, aliceId.address);

    const r1 = await alice.send(CHAT, "hi bob");
    expect(r1.encrypted).toBe(true);
    const r2 = await bob.send(CHAT, "hey alice");
    expect(r2.encrypted).toBe(true);

    // Bob reads Alice's message decrypted, and sees correct authorship.
    const bobView = await bob.getMessages(CHAT);
    const fromAlice = bobView.find((m) => m.isEncrypted && m.sender === aliceId.address);
    expect(fromAlice?.decrypted).toBe("hi bob");
    expect(fromAlice?.isMe).toBe(false);

    const mine = bobView.find((m) => m.isEncrypted && m.sender === bobId.address);
    expect(mine?.decrypted).toBe("hey alice");
    expect(mine?.isMe).toBe(true);

    // Key-exchange messages are classified, not shown as bodies.
    expect(bobView.filter((m) => m.isKeyExchange).length).toBe(2);
  });

  it("resolves and caches the peer key (most-recent wins)", async () => {
    const { alice, bob, bobId } = await makePair();
    await alice.publishMyKey(CHAT);
    await bob.publishMyKey(CHAT);

    const k1 = await alice.getPeerKey(CHAT);
    expect(k1).not.toBeNull();
    // From cache (no re-scan needed) — still the same value.
    const k2 = await alice.getPeerKey(CHAT);
    expect(k2).toBe(k1);
    // The resolved peer key is Bob's actual public key.
    expect(Array.from(k1!)).toEqual(Array.from(bobId.keypair.publicKey));
  });

  it("hasPublishedMyKey reflects key publication", async () => {
    const { alice } = await makePair();
    expect(await alice.hasPublishedMyKey(CHAT)).toBe(false);
    await alice.publishMyKey(CHAT);
    expect(await alice.hasPublishedMyKey(CHAT)).toBe(true);
  });

  it("falls back to PLAIN when the peer key is unknown (default)", async () => {
    const { alice } = await makePair(); // bob never publishes
    const res = await alice.send(CHAT, "no encryption yet");
    expect(res.encrypted).toBe(false);

    const view = await alice.getMessages(CHAT);
    const plain = view.find((m) => m.isPlaintext);
    expect(plain?.decrypted).toBe("no encryption yet");
    expect(isPlaintextMessage(plain!.content)).toBe(true);
  });

  it("pins the peer key to the expected sender (ignores an injected key)", async () => {
    // Bob publishes his real key; Mallory injects a later PUBKEY on a permissive transport.
    const { bob, aliceId, bobId, transport } = await makePair();
    await bob.publishMyKey(CHAT);

    const mallory = await makeIdentity(666);
    const malloryT = transport.withSender(mallory.address);
    await malloryT.sendMessage({
      chatId: CHAT,
      messageIndex: 99,
      content: formatPubkeyMessage(mallory.keypair.publicKey),
    });

    // Unpinned: most-recent-wins adopts Mallory's key (the MITM the pin prevents).
    const unpinned = new P2PChatClient({ transport, identity: aliceId });
    const adopted = await unpinned.getPeerKey(CHAT);
    expect(Array.from(adopted!)).toEqual(Array.from(mallory.keypair.publicKey));

    // Pinned to Bob: Mallory's key is ignored, Bob's real key is used.
    const pinned = new P2PChatClient({ transport, identity: aliceId, peerAddress: bobId.address });
    const trusted = await pinned.getPeerKey(CHAT);
    expect(Array.from(trusted!)).toEqual(Array.from(bobId.keypair.publicKey));
  });

  it("throws instead of PLAIN when fallback is disabled", async () => {
    const { alice } = await makePair({ allowPlaintextFallback: false });
    await expect(alice.send(CHAT, "should fail")).rejects.toThrow(/peer encryption key not found/);
  });

  it("assigns sequential message indexes via the default next-index logic", async () => {
    const { alice, bob } = await makePair();
    await alice.publishMyKey(CHAT); // idx 0
    await bob.publishMyKey(CHAT); // idx 1
    const r = await alice.send(CHAT, "third"); // idx 2
    expect(r.messageIndex).toBe(2);

    const raw = await alice.getMessages(CHAT);
    expect(raw.map((m) => m.messageIndex)).toEqual([0, 1, 2]);
    expect(isPubkeyMessage(raw[0]!.content)).toBe(true);
    expect(isEncryptedMessage(raw[2]!.content)).toBe(true);
  });
});
