/**
 * Core E2E crypto primitives.
 *
 * NaCl Box (X25519-XSalsa20-Poly1305) — the same authenticated public-key
 * encryption scheme used by Signal. Ported from the audited Shyft.lol
 * implementation; the wire format and key derivation are kept byte-for-byte
 * compatible so data produced here interoperates with the original app.
 *
 *   key derivation: signMessage("...-encryption-key-v1:{address}") -> SHA-256 -> X25519 keypair
 *   encrypted msg:  "ENC:{base64_nonce}:{base64_ciphertext}"
 *
 * See SECURITY notes in the README for the known limitations (W-1..W-6) that
 * this v0.1.0 baseline inherits from the audit.
 */

import nacl from "tweetnacl";

export type BoxKeyPair = nacl.BoxKeyPair;

/** Function that signs a message with the user's wallet (Ed25519), e.g. a Solana wallet adapter's `signMessage`. */
export type SignMessage = (message: Uint8Array) => Promise<Uint8Array>;

/** Default domain string for key derivation. Versioned for future migration. */
export const DEFAULT_KEY_DERIVATION_CONTEXT = "shyft-encryption-key-v1";

// ========== Base64 (universal: Node Buffer or browser btoa/atob) ==========

const hasBuffer =
  typeof globalThis !== "undefined" &&
  typeof (globalThis as { Buffer?: unknown }).Buffer !== "undefined";

/** Encode bytes to a standard base64 string. Works in browser, Node, and SSR. */
export function toBase64(bytes: Uint8Array): string {
  if (hasBuffer) {
    return Buffer.from(bytes).toString("base64");
  }
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary);
}

/** Decode a base64 string to bytes. Works in browser, Node, and SSR. */
export function fromBase64(str: string): Uint8Array {
  if (hasBuffer) {
    return new Uint8Array(Buffer.from(str, "base64"));
  }
  const binary = atob(str);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

// ========== SubtleCrypto access (browser + Node >= 18) ==========

function getSubtle(): SubtleCrypto {
  const c = (globalThis as { crypto?: Crypto }).crypto;
  if (!c?.subtle) {
    throw new Error(
      "@tetrac/p2p-sdk: WebCrypto SubtleCrypto is unavailable. Run in a browser or Node >= 18 (globalThis.crypto.subtle).",
    );
  }
  return c.subtle;
}

/**
 * Return a copy whose backing buffer is exactly these bytes. `Uint8Array.slice`
 * honors the view's byteOffset/byteLength, so the result is safe to hash even
 * when the input is a subarray view into a larger ArrayBuffer.
 */
function normalizeBytes(view: Uint8Array): Uint8Array {
  return view.slice();
}

// ========== Key Derivation ==========

/**
 * Derive a deterministic X25519 encryption keypair from a wallet signature.
 *
 * The wallet signs a fixed, address-bound message; the Ed25519 signature is
 * SHA-256 hashed to produce the 32-byte X25519 secret key. Deterministic —
 * the same wallet always yields the same keypair (no on-disk persistence
 * needed). The secret key never leaves memory.
 *
 * @param walletAddress  the signer's public address (bound into the message)
 * @param signMessage    wallet signing function (e.g. wallet adapter signMessage)
 * @param context        domain string, versioned (default `shyft-encryption-key-v1`)
 */
export async function deriveEncryptionKeypair(
  walletAddress: string,
  signMessage: SignMessage,
  context: string = DEFAULT_KEY_DERIVATION_CONTEXT,
): Promise<BoxKeyPair> {
  const msg = new TextEncoder().encode(`${context}:${walletAddress}`);
  const signature = await signMessage(msg);
  // Hash exactly the signature bytes. A wallet may return a Uint8Array that is
  // a subarray view into a larger ArrayBuffer; hashing the raw `signature.buffer`
  // would include the whole backing buffer (extra / unrelated bytes) and derive
  // the wrong key. `normalizeBytes` copies into a fresh, exactly-sized (and
  // never shared) ArrayBuffer, so hashing its buffer covers only the signature.
  const sigBytes = normalizeBytes(signature);
  const hashBuffer = await getSubtle().digest("SHA-256", sigBytes.buffer as ArrayBuffer);
  const secretKey = new Uint8Array(hashBuffer);
  return nacl.box.keyPair.fromSecretKey(secretKey);
}

// ========== Encryption / Decryption ==========

/**
 * Encrypt a plaintext string with NaCl Box.
 * sender's secret key + recipient's public key -> authenticated ciphertext.
 *
 * @returns wire string `ENC:{base64_nonce}:{base64_ciphertext}`
 * @throws if encryption fails (e.g. malformed keys)
 */
export function encryptMessage(
  plaintext: string,
  senderSecretKey: Uint8Array,
  recipientPublicKey: Uint8Array,
): string {
  const messageBytes = new TextEncoder().encode(plaintext);
  const nonce = nacl.randomBytes(nacl.box.nonceLength); // 24 bytes
  const encrypted = nacl.box(messageBytes, nonce, recipientPublicKey, senderSecretKey);
  if (!encrypted) throw new Error("Encryption failed");
  return `ENC:${toBase64(nonce)}:${toBase64(encrypted)}`;
}

/**
 * Decrypt an `ENC:` wire string with NaCl Box.
 * sender's public key + recipient's secret key -> plaintext.
 *
 * Returns `null` on any failure (wrong keys, tampered ciphertext, bad format).
 * Poly1305 integrity is verified on every call — tampering yields `null`.
 */
export function decryptMessage(
  encryptedContent: string,
  senderPublicKey: Uint8Array,
  recipientSecretKey: Uint8Array,
): string | null {
  if (!encryptedContent.startsWith("ENC:")) return null;
  const parts = encryptedContent.split(":");
  if (parts.length !== 3) return null;
  try {
    const nonce = fromBase64(parts[1]!);
    const encrypted = fromBase64(parts[2]!);
    const decrypted = nacl.box.open(encrypted, nonce, senderPublicKey, recipientSecretKey);
    if (!decrypted) return null;
    return new TextDecoder().decode(decrypted);
  } catch {
    return null;
  }
}
