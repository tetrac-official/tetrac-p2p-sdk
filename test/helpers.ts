/**
 * Test helpers. Not a test file (no `.test.ts` suffix) so vitest ignores it.
 *
 * Simulates a wallet the same way the original `test-p2p/shared.ts` harness
 * does: a deterministic Ed25519 keypair whose `signMessage` produces a real
 * detached signature, so `deriveEncryptionKeypair` exercises the true path.
 */

import nacl from "tweetnacl";
import { deriveEncryptionKeypair, toBase64 } from "../src/crypto.js";
import { P2PChatClient } from "../src/client.js";
import { InMemoryTransport } from "../src/memory-transport.js";
import type { SignMessage } from "../src/crypto.js";
import type { P2PIdentity } from "../src/transport.js";

export interface FakeWallet {
  address: string;
  signMessage: SignMessage;
}

/** Build a deterministic wallet from a numeric seed. */
export function makeWallet(seed: number): FakeWallet {
  const seedBytes = new Uint8Array(32).fill(seed);
  const kp = nacl.sign.keyPair.fromSeed(seedBytes);
  const address = toBase64(kp.publicKey);
  const signMessage: SignMessage = async (msg) => nacl.sign.detached(msg, kp.secretKey);
  return { address, signMessage };
}

/** Derive a full P2PIdentity from a fake wallet. */
export async function makeIdentity(seed: number): Promise<P2PIdentity> {
  const wallet = makeWallet(seed);
  const keypair = await deriveEncryptionKeypair(wallet.address, wallet.signMessage);
  return { address: wallet.address, keypair };
}

/**
 * Two clients (Alice, Bob) over one shared in-memory store, each acting as
 * itself. Mirrors a real two-party chat.
 */
export async function makePair(opts: { allowPlaintextFallback?: boolean } = {}): Promise<{
  alice: P2PChatClient;
  bob: P2PChatClient;
  aliceId: P2PIdentity;
  bobId: P2PIdentity;
  transport: InMemoryTransport;
}> {
  const aliceId = await makeIdentity(1);
  const bobId = await makeIdentity(2);
  const aliceT = new InMemoryTransport(aliceId.address);
  const bobT = aliceT.withSender(bobId.address);
  const alice = new P2PChatClient({ transport: aliceT, identity: aliceId, ...opts });
  const bob = new P2PChatClient({ transport: bobT, identity: bobId, ...opts });
  return { alice, bob, aliceId, bobId, transport: aliceT };
}
