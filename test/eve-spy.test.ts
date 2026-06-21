/**
 * Port of `test-p2p/eve-spy.ts` as a unit test.
 *
 * Alice and Bob exchange keys and send an encrypted message over a transport.
 * Eve has her own keypair and ONLY the public on-transport data (everything
 * `getMessages` returns: both public keys, the nonce, the ciphertext). She must
 * fail every decryption attempt — including 200 random keypairs.
 */

import { describe, it, expect } from "vitest";
import nacl from "tweetnacl";
import { decryptMessage } from "../src/crypto.js";
import { parsePubkeyMessage, isEncryptedMessage, isPubkeyMessage } from "../src/protocol.js";
import { makePair, makeIdentity } from "./helpers.js";

const CHAT = "chat-eve";

describe("eavesdropper (Eve) cannot decrypt", () => {
  it("fails every attempt with only public on-transport data", async () => {
    const { alice, bob, aliceId, bobId, transport } = await makePair();

    // Alice & Bob exchange keys; Bob sends Alice an encrypted message.
    await alice.ensureChat(CHAT, bobId.address);
    await bob.ensureChat(CHAT, aliceId.address);
    const sent = await bob.send(CHAT, "meet me at the safehouse at midnight");
    expect(sent.encrypted).toBe(true);

    // ── Eve: only public data ──
    const eve = await makeIdentity(999);
    const publicMessages = await transport.getMessages(CHAT);

    // Eve harvests both public keys from the PUBKEY: messages.
    const pubkeys = publicMessages
      .filter((m) => isPubkeyMessage(m.content))
      .map((m) => parsePubkeyMessage(m.content)!)
      .filter(Boolean);
    expect(pubkeys.length).toBe(2); // alice + bob, both public by design

    // Eve grabs the encrypted message.
    const encMsg = publicMessages.find((m) => isEncryptedMessage(m.content));
    expect(encMsg).toBeDefined();
    const ciphertext = encMsg!.content;

    let successes = 0;

    // Attempt 1 & 2: Eve's own secret key against each public key.
    for (const pk of pubkeys) {
      if (decryptMessage(ciphertext, pk, eve.keypair.secretKey) !== null) successes++;
    }

    // Attempt 3: 200 random keypairs against each public key (400 tries).
    for (let i = 0; i < 200; i++) {
      const rk = nacl.box.keyPair();
      for (const pk of pubkeys) {
        if (decryptMessage(ciphertext, pk, rk.secretKey) !== null) successes++;
      }
    }

    expect(successes).toBe(0);

    // Sanity: the legitimate recipient (Alice) CAN read it.
    const aliceView = await alice.getMessages(CHAT);
    const decryptedForAlice = aliceView.find((m) => m.isEncrypted)?.decrypted;
    expect(decryptedForAlice).toBe("meet me at the safehouse at midnight");
  });
});
