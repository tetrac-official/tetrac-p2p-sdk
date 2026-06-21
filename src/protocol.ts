/**
 * Wire-format helpers for the on-transport message protocol.
 *
 * Every message stored by a transport is a single string with a typed prefix:
 *
 *   PUBKEY:{base64_pubkey}              key-exchange — publishes a participant's X25519 public key
 *   ENC:{base64_nonce}:{base64_cipher}  E2E encrypted message body
 *   PLAIN:{utf8}                        unencrypted fallback (sent before peer key is known)
 *
 * These prefixes are the contract between the SDK and whatever transport
 * persists the strings (Solana account, WebSocket frame, REST row, ...).
 */

import { toBase64, fromBase64 } from "./crypto.js";

export const PREFIX_PUBKEY = "PUBKEY:";
export const PREFIX_ENC = "ENC:";
export const PREFIX_PLAIN = "PLAIN:";

// ========== PUBKEY (key exchange) ==========

/** Format an X25519 public key for on-transport publication. */
export function formatPubkeyMessage(encryptionPublicKey: Uint8Array): string {
  return `${PREFIX_PUBKEY}${toBase64(encryptionPublicKey)}`;
}

/** Parse a `PUBKEY:` message back into raw key bytes. Returns `null` if malformed. */
export function parsePubkeyMessage(content: string): Uint8Array | null {
  if (!content.startsWith(PREFIX_PUBKEY)) return null;
  try {
    return fromBase64(content.slice(PREFIX_PUBKEY.length));
  } catch {
    return null;
  }
}

/** True if the content is a key-exchange message. */
export function isPubkeyMessage(content: string): boolean {
  return content.startsWith(PREFIX_PUBKEY);
}

// ========== ENC (encrypted body) ==========

/** True if the content is an E2E encrypted message. */
export function isEncryptedMessage(content: string): boolean {
  return content.startsWith(PREFIX_ENC);
}

// ========== PLAIN (unencrypted fallback) ==========

/**
 * Wrap plaintext for unencrypted transport.
 *
 * SECURITY: `PLAIN:` content is permanently readable by anyone with transport
 * access. It exists only as a fallback for messages sent before the peer's key
 * is known (PRD weakness W-3). Disable via `allowPlaintextFallback: false` on
 * the client.
 */
export function formatPlaintextMessage(text: string): string {
  return `${PREFIX_PLAIN}${text}`;
}

/** True if the content is an unencrypted fallback message. */
export function isPlaintextMessage(content: string): boolean {
  return content.startsWith(PREFIX_PLAIN);
}

/** Strip the `PLAIN:` prefix. Returns `null` if the content is not a plaintext message. */
export function parsePlaintextMessage(content: string): string | null {
  if (!content.startsWith(PREFIX_PLAIN)) return null;
  return content.slice(PREFIX_PLAIN.length);
}
