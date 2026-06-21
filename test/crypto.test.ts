import { describe, it, expect } from "vitest";
import {
  deriveEncryptionKeypair,
  encryptMessage,
  decryptMessage,
  toBase64,
  fromBase64,
} from "../src/crypto.js";
import { makeWallet } from "./helpers.js";

describe("base64", () => {
  it("round-trips arbitrary bytes", () => {
    const bytes = new Uint8Array([0, 1, 2, 250, 251, 255, 128, 64]);
    expect(Array.from(fromBase64(toBase64(bytes)))).toEqual(Array.from(bytes));
  });
});

describe("deriveEncryptionKeypair", () => {
  it("is deterministic for the same wallet", async () => {
    const w = makeWallet(7);
    const a = await deriveEncryptionKeypair(w.address, w.signMessage);
    const b = await deriveEncryptionKeypair(w.address, w.signMessage);
    expect(toBase64(a.publicKey)).toBe(toBase64(b.publicKey));
    expect(toBase64(a.secretKey)).toBe(toBase64(b.secretKey));
    expect(a.secretKey.length).toBe(32);
    expect(a.publicKey.length).toBe(32);
  });

  it("produces different keys for different wallets", async () => {
    const w1 = makeWallet(1);
    const w2 = makeWallet(2);
    const k1 = await deriveEncryptionKeypair(w1.address, w1.signMessage);
    const k2 = await deriveEncryptionKeypair(w2.address, w2.signMessage);
    expect(toBase64(k1.publicKey)).not.toBe(toBase64(k2.publicKey));
  });
});

describe("encrypt / decrypt", () => {
  it("round-trips between two parties", async () => {
    const a = await deriveEncryptionKeypair(...walletArgs(1));
    const b = await deriveEncryptionKeypair(...walletArgs(2));
    const wire = encryptMessage("hello bob 🔒", a.secretKey, b.publicKey);
    expect(wire.startsWith("ENC:")).toBe(true);
    expect(decryptMessage(wire, a.publicKey, b.secretKey)).toBe("hello bob 🔒");
  });

  it("returns null when the ciphertext is tampered with", async () => {
    const a = await deriveEncryptionKeypair(...walletArgs(1));
    const b = await deriveEncryptionKeypair(...walletArgs(2));
    const wire = encryptMessage("secret", a.secretKey, b.publicKey);

    const [, nonceB64, cipherB64] = wire.split(":");
    const cipher = fromBase64(cipherB64!);
    cipher[0] = cipher[0]! ^ 0xff; // flip a byte
    const tampered = `ENC:${nonceB64}:${toBase64(cipher)}`;

    expect(decryptMessage(tampered, a.publicKey, b.secretKey)).toBeNull();
  });

  it("returns null for the wrong recipient key", async () => {
    const a = await deriveEncryptionKeypair(...walletArgs(1));
    const b = await deriveEncryptionKeypair(...walletArgs(2));
    const eve = await deriveEncryptionKeypair(...walletArgs(3));
    const wire = encryptMessage("not for eve", a.secretKey, b.publicKey);
    expect(decryptMessage(wire, a.publicKey, eve.secretKey)).toBeNull();
  });

  it("returns null for non-ENC content", () => {
    const a = makeWallet(1);
    void a;
    expect(decryptMessage("PUBKEY:abc", new Uint8Array(32), new Uint8Array(32))).toBeNull();
    expect(decryptMessage("ENC:onlyonepart", new Uint8Array(32), new Uint8Array(32))).toBeNull();
  });
});

// Convenience: spread into deriveEncryptionKeypair(address, signMessage).
function walletArgs(seed: number): [string, (m: Uint8Array) => Promise<Uint8Array>] {
  const w = makeWallet(seed);
  return [w.address, w.signMessage];
}
