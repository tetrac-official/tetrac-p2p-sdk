/**
 * The pluggable transport contract.
 *
 * The SDK is transport-agnostic: it knows how to derive keys, encrypt, and
 * orchestrate key exchange, but it never talks to a network. A `Transport`
 * adapts those operations onto whatever actually persists messages — a Solana
 * program, a WebSocket relay, a REST API, a local store for tests, etc.
 *
 * A transport only moves opaque strings. It does not (and must not) understand
 * the `PUBKEY:` / `ENC:` / `PLAIN:` wire format — that stays in the SDK.
 */

import type { BoxKeyPair } from "./crypto.js";

/** A single message as stored/returned by a transport, before SDK decoding. */
export interface RawMessage {
  /** Zero-based position within the chat. Determines ordering and the next free slot. */
  messageIndex: number;
  /** Address of the sender (matches `P2PIdentity.address` of whoever sent it). */
  sender: string;
  /** Opaque wire string (`PUBKEY:` / `ENC:` / `PLAIN:` / arbitrary). */
  content: string;
  /** Optional transport timestamp (seconds or ms — transport-defined). */
  timestamp?: number;
  /** Optional payment metadata, passed through untouched. */
  isPayment?: boolean;
  paymentAmount?: number;
}

/** Arguments for sending one message. */
export interface SendMessageArgs {
  chatId: string;
  messageIndex: number;
  content: string;
  isPayment?: boolean;
  paymentAmount?: number;
}

/**
 * Adapter between the SDK and a concrete message store.
 *
 * Required: `sendMessage`, `getMessages`.
 * Optional: `createChat` (if the backend needs an explicit container),
 * `getNextMessageIndex` (override the default `max(index)+1` derivation, e.g.
 * to avoid a race by reading an on-chain counter).
 */
export interface Transport {
  /** Persist a message at `messageIndex` in `chatId`. Returns a transport id (e.g. a tx signature). */
  sendMessage(args: SendMessageArgs): Promise<{ id: string }>;

  /** Fetch all messages for a chat, ordered by `messageIndex` ascending. */
  getMessages(chatId: string): Promise<RawMessage[]>;

  /** Optionally create the chat container before the first message. */
  createChat?(args: { chatId: string; peer: string }): Promise<{ id: string }>;

  /** Optionally compute the next free message index. Defaults to `max(messageIndex)+1`. */
  getNextMessageIndex?(chatId: string): Promise<number>;
}

/** Caller identity: an address plus the derived X25519 keypair. */
export interface P2PIdentity {
  /** The signer's public address (must match the `sender` field on their messages). */
  address: string;
  /** X25519 keypair from {@link deriveEncryptionKeypair}. The secret key stays in memory. */
  keypair: BoxKeyPair;
}

/** A message after SDK classification + decryption. */
export interface DecodedMessage {
  messageIndex: number;
  sender: string;
  /** Original opaque wire content. */
  content: string;
  /**
   * Human-readable text, or `null`:
   * - `ENC:` -> decrypted plaintext, or `null` if decryption failed.
   * - `PLAIN:` -> the stripped text.
   * - `PUBKEY:` / other -> `null` (no body to show).
   */
  decrypted: string | null;
  /** True for `PUBKEY:` key-exchange messages. */
  isKeyExchange: boolean;
  /** True for `ENC:` messages. */
  isEncrypted: boolean;
  /** True for `PLAIN:` messages. */
  isPlaintext: boolean;
  /** True if this message was sent by the current identity. */
  isMe: boolean;
  timestamp?: number;
  isPayment?: boolean;
  paymentAmount?: number;
}
