/**
 * Unit tests for the wire-format helpers in src/protocol.ts.
 *
 * Covers parse/format round-trips, the null/false branches of the type guards,
 * and the malformed-input handling that the rest of the SDK relies on
 * (parsePubkeyMessage on non-PUBKEY + invalid base64, parsePlaintextMessage on
 * non-PLAIN, and the is*Message guards in both true and false states).
 */

import { describe, it, expect } from "vitest";
import {
  formatPubkeyMessage,
  parsePubkeyMessage,
  isPubkeyMessage,
  isEncryptedMessage,
  isPlaintextMessage,
  parsePlaintextMessage,
  formatPlaintextMessage,
  PREFIX_PUBKEY,
  PREFIX_ENC,
  PREFIX_PLAIN,
} from "../src/protocol.js";
import { toBase64 } from "../src/crypto.js";

describe("parsePubkeyMessage", () => {
  it("round-trips a 32-byte key through formatPubkeyMessage", () => {
    const key = new Uint8Array(32);
    for (let i = 0; i < 32; i++) key[i] = (i * 7 + 3) & 0xff;
    const wire = formatPubkeyMessage(key);
    expect(wire.startsWith(PREFIX_PUBKEY)).toBe(true);
    const parsed = parsePubkeyMessage(wire);
    expect(parsed).not.toBeNull();
    expect(Array.from(parsed!)).toEqual(Array.from(key));
  });

  it("returns null for non-PUBKEY input", () => {
    expect(parsePubkeyMessage("ENC:nonce:cipher")).toBeNull();
    expect(parsePubkeyMessage("PLAIN:hello")).toBeNull();
    expect(parsePubkeyMessage("")).toBeNull();
    expect(parsePubkeyMessage("just some text")).toBeNull();
  });

  it("never throws on invalid base64 after the prefix (try/catch path)", () => {
    // The decoder behaves differently across runtimes: Node's `Buffer.from(s,
    // "base64")` is LENIENT (silently drops invalid chars, never throws), while
    // a browser's `atob` THROWS on bad input (which parsePubkeyMessage catches
    // -> null). The contract the SDK depends on is "no exception escapes" and,
    // crucially, that a junk PUBKEY never decodes to a usable 32-byte key — so
    // getPeerKey's `key.length === 32` guard rejects it either way.
    const bad = `${PREFIX_PUBKEY}!!!not@@@base64`;
    const result = parsePubkeyMessage(bad); // must not throw
    if (result === null) {
      expect(result).toBeNull(); // browser/atob path
    } else {
      // Node/Buffer path: decodes to a short, non-key-length array.
      expect(result.length).not.toBe(32);
    }
  });

  it("decodes a too-short PUBKEY without throwing (caller length-guards it)", () => {
    const shortWire = `${PREFIX_PUBKEY}${toBase64(new Uint8Array(8))}`;
    const parsed = parsePubkeyMessage(shortWire);
    expect(parsed).not.toBeNull();
    expect(parsed!.length).toBe(8); // not 32 — getPeerKey ignores it
  });
});

describe("parsePlaintextMessage", () => {
  it("strips the prefix on a real PLAIN: message", () => {
    const wire = `${PREFIX_PLAIN}hello world 🔓`;
    expect(parsePlaintextMessage(wire)).toBe("hello world 🔓");
  });

  it("round-trips through formatPlaintextMessage", () => {
    const text = "edge: contains a : colon and trailing PLAIN:nested";
    const wire = formatPlaintextMessage(text);
    expect(parsePlaintextMessage(wire)).toBe(text);
  });

  it("returns the empty string for a bare PLAIN: prefix", () => {
    expect(parsePlaintextMessage(PREFIX_PLAIN)).toBe("");
  });

  it("returns null for non-PLAIN input", () => {
    expect(parsePlaintextMessage("ENC:nonce:cipher")).toBeNull();
    expect(parsePlaintextMessage(`${PREFIX_PUBKEY}abc`)).toBeNull();
    expect(parsePlaintextMessage("")).toBeNull();
    expect(parsePlaintextMessage("plain without prefix")).toBeNull();
  });
});

describe("type guards (true AND false cases)", () => {
  const pubkey = `${PREFIX_PUBKEY}${toBase64(new Uint8Array(32))}`;
  const enc = `${PREFIX_ENC}${toBase64(new Uint8Array(24))}:${toBase64(new Uint8Array(48))}`;
  const plain = `${PREFIX_PLAIN}hi`;

  it("isPubkeyMessage", () => {
    expect(isPubkeyMessage(pubkey)).toBe(true);
    expect(isPubkeyMessage(enc)).toBe(false);
    expect(isPubkeyMessage(plain)).toBe(false);
    expect(isPubkeyMessage("")).toBe(false);
  });

  it("isEncryptedMessage", () => {
    expect(isEncryptedMessage(enc)).toBe(true);
    expect(isEncryptedMessage(pubkey)).toBe(false);
    expect(isEncryptedMessage(plain)).toBe(false);
    expect(isEncryptedMessage("")).toBe(false);
  });

  it("isPlaintextMessage", () => {
    expect(isPlaintextMessage(plain)).toBe(true);
    expect(isPlaintextMessage(pubkey)).toBe(false);
    expect(isPlaintextMessage(enc)).toBe(false);
    expect(isPlaintextMessage("")).toBe(false);
  });
});
