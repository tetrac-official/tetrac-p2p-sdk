/**
 * P2PChatClient — transport-agnostic orchestration of the E2E chat protocol.
 *
 * Ported from the E2E section of Shyft.lol's `src/lib/program.ts`, with every
 * Solana/Anchor call replaced by a {@link Transport} method. The client owns:
 *   - publishing the caller's public key (key exchange)
 *   - locating the peer's public key (most-recent-wins, cached)
 *   - encrypting + sending messages (with optional PLAIN fallback)
 *   - fetching + decrypting + classifying messages
 *
 * It is bound to one {@link P2PIdentity} (address + X25519 keypair). The secret
 * key never leaves this object's memory.
 */

import { encryptMessage, decryptMessage } from "./crypto.js";
import {
  formatPubkeyMessage,
  parsePubkeyMessage,
  formatPlaintextMessage,
  isPubkeyMessage,
  isEncryptedMessage,
  isPlaintextMessage,
  parsePlaintextMessage,
} from "./protocol.js";
import type { Transport, P2PIdentity, DecodedMessage, RawMessage } from "./transport.js";

export interface Logger {
  debug?: (...args: unknown[]) => void;
  warn?: (...args: unknown[]) => void;
}

export interface P2PChatClientOptions {
  transport: Transport;
  identity: P2PIdentity;
  /**
   * Expected peer address. When set, only a `PUBKEY:` published by THIS sender
   * is accepted as the peer key — every other sender's key is ignored. Strongly
   * recommended whenever the transport does not itself guarantee that only the
   * two intended participants can post (otherwise a third party could inject a
   * key and MITM the session). Leave unset only when the transport enforces
   * participants (e.g. a 2-party on-chain PDA).
   */
  peerAddress?: string;
  /** Max messages to scan when locating the peer key. Default 60. */
  scanLimit?: number;
  /**
   * If the peer's key isn't known yet, send messages as readable `PLAIN:`
   * instead of throwing. Default `true` (matches the audited app). Set `false`
   * to make {@link P2PChatClient.send} reject until key exchange completes.
   */
  allowPlaintextFallback?: boolean;
  /** Optional logger. Silent by default (libraries shouldn't spam the console). */
  logger?: Logger;
}

export interface SendResult {
  /** Transport id of the sent message (e.g. a tx signature). */
  id: string;
  /** The message index it was written to. */
  messageIndex: number;
  /** `true` if sent as `ENC:`, `false` if it fell back to `PLAIN:`. */
  encrypted: boolean;
}

export class P2PChatClient {
  private readonly transport: Transport;
  private readonly identity: P2PIdentity;
  private readonly peerAddress?: string;
  private readonly scanLimit: number;
  private readonly allowPlaintextFallback: boolean;
  private readonly log: Logger;

  /** Cached peer key per chat. Lives only as long as this instance. */
  private readonly peerKeyCache = new Map<string, Uint8Array>();

  constructor(options: P2PChatClientOptions) {
    this.transport = options.transport;
    this.identity = options.identity;
    this.peerAddress = options.peerAddress;
    this.scanLimit = options.scanLimit ?? 60;
    this.allowPlaintextFallback = options.allowPlaintextFallback ?? true;
    this.log = options.logger ?? {};
  }

  /** The address this client acts as. */
  get address(): string {
    return this.identity.address;
  }

  // ========== Message indexing ==========

  /**
   * Next free message index. Uses the transport's override if present,
   * otherwise `max(messageIndex) + 1` (0 for an empty chat).
   */
  async getNextMessageIndex(chatId: string): Promise<number> {
    if (this.transport.getNextMessageIndex) {
      return this.transport.getNextMessageIndex(chatId);
    }
    const messages = await this.transport.getMessages(chatId);
    if (messages.length === 0) return 0;
    return messages.reduce((max, m) => Math.max(max, m.messageIndex), -1) + 1;
  }

  // ========== Key exchange ==========

  /** Publish our X25519 public key into the chat (idempotent if already present). */
  async publishMyKey(chatId: string): Promise<{ id: string; messageIndex: number }> {
    const messageIndex = await this.getNextMessageIndex(chatId);
    const content = formatPubkeyMessage(this.identity.keypair.publicKey);
    const { id } = await this.transport.sendMessage({ chatId, messageIndex, content });
    return { id, messageIndex };
  }

  /** Has the current identity already published its key in this chat? */
  async hasPublishedMyKey(chatId: string): Promise<boolean> {
    const messages = await this.transport.getMessages(chatId);
    return messages.some((m) => m.sender === this.identity.address && isPubkeyMessage(m.content));
  }

  /**
   * Locate the peer's encryption public key — the most recent `PUBKEY:` from a
   * sender other than us, within the first `scanLimit` messages. Cached per
   * chat for the lifetime of this client.
   *
   * If `peerAddress` is pinned (constructor or `opts.peerAddress`), only that
   * sender's key is accepted; all other senders are ignored. See the
   * {@link P2PChatClientOptions.peerAddress} note for the MITM rationale.
   *
   * @param opts.force re-scan even if a cached value exists.
   * @param opts.peerAddress override the pinned expected peer for this call.
   */
  async getPeerKey(
    chatId: string,
    opts: { force?: boolean; peerAddress?: string } = {},
  ): Promise<Uint8Array | null> {
    if (!opts.force && this.peerKeyCache.has(chatId)) {
      return this.peerKeyCache.get(chatId)!;
    }

    const expectedPeer = opts.peerAddress ?? this.peerAddress;
    const messages = await this.transport.getMessages(chatId);
    let latest: Uint8Array | null = null;

    for (const m of messages.slice(0, this.scanLimit)) {
      if (m.sender === this.identity.address) continue;
      if (expectedPeer && m.sender !== expectedPeer) continue; // pin to the expected peer
      if (!isPubkeyMessage(m.content)) continue;
      const key = parsePubkeyMessage(m.content);
      if (key && key.length === 32) {
        latest = key; // keep scanning — most-recent wins
      }
    }

    if (latest) {
      this.peerKeyCache.set(chatId, latest);
      this.log.debug?.(`[p2p-sdk] peer key resolved for chat ${chatId}`);
    } else {
      this.log.debug?.(`[p2p-sdk] no peer key found for chat ${chatId}`);
    }
    return latest;
  }

  /** Drop cached peer key(s). Forces the next {@link getPeerKey} to re-scan. */
  clearPeerKeyCache(chatId?: string): void {
    if (chatId === undefined) this.peerKeyCache.clear();
    else this.peerKeyCache.delete(chatId);
  }

  /**
   * Ensure the chat exists and our key is published. Call once when opening a
   * chat. `peer` is only used if the transport implements `createChat`.
   */
  async ensureChat(chatId: string, peer?: string): Promise<void> {
    if (this.transport.createChat && peer) {
      const existing = await this.transport.getMessages(chatId);
      if (existing.length === 0) {
        await this.transport.createChat({ chatId, peer });
      }
    }
    if (!(await this.hasPublishedMyKey(chatId))) {
      await this.publishMyKey(chatId);
    }
  }

  // ========== Send ==========

  /**
   * Encrypt and send a message. If the peer key is known the body is `ENC:`;
   * otherwise it falls back to `PLAIN:` (unless `allowPlaintextFallback` is
   * `false`, in which case this throws).
   */
  async send(chatId: string, plaintext: string): Promise<SendResult> {
    const peerKey = await this.getPeerKey(chatId);
    const messageIndex = await this.getNextMessageIndex(chatId);

    let content: string;
    let encrypted: boolean;
    if (peerKey) {
      content = encryptMessage(plaintext, this.identity.keypair.secretKey, peerKey);
      encrypted = true;
    } else if (this.allowPlaintextFallback) {
      content = formatPlaintextMessage(plaintext);
      encrypted = false;
      this.log.warn?.(
        `[p2p-sdk] peer key unknown for chat ${chatId} — sending PLAIN (readable on transport)`,
      );
    } else {
      throw new Error(
        `@tetrac/p2p-sdk: peer encryption key not found for chat ${chatId}. ` +
          `Wait for key exchange or enable allowPlaintextFallback.`,
      );
    }

    const { id } = await this.transport.sendMessage({ chatId, messageIndex, content });
    return { id, messageIndex, encrypted };
  }

  // ========== Read ==========

  /**
   * Fetch all messages and decode them: decrypt `ENC:` with the peer key,
   * strip `PLAIN:`, and classify each. Returns ordered `DecodedMessage`s.
   */
  async getMessages(chatId: string): Promise<DecodedMessage[]> {
    const [raw, peerKey] = await Promise.all([
      this.transport.getMessages(chatId),
      this.getPeerKey(chatId),
    ]);
    return raw.map((m) => this.decode(m, peerKey));
  }

  /** Decode a single raw message against the resolved peer key. */
  decode(m: RawMessage, peerKey: Uint8Array | null): DecodedMessage {
    const isMe = m.sender === this.identity.address;
    const isKeyExchange = isPubkeyMessage(m.content);
    const isEncrypted = isEncryptedMessage(m.content);
    const isPlaintext = isPlaintextMessage(m.content);

    let decrypted: string | null = null;
    if (isPlaintext) {
      decrypted = parsePlaintextMessage(m.content);
    } else if (isEncrypted) {
      if (peerKey) {
        decrypted = decryptMessage(m.content, peerKey, this.identity.keypair.secretKey);
        if (decrypted === null) {
          this.log.warn?.(
            `[p2p-sdk] decrypt failed for msg[${m.messageIndex}] in chat (isMe=${isMe})`,
          );
        }
      }
    }

    return {
      messageIndex: m.messageIndex,
      sender: m.sender,
      content: m.content,
      decrypted,
      isKeyExchange,
      isEncrypted,
      isPlaintext,
      isMe,
      timestamp: m.timestamp,
      isPayment: m.isPayment,
      paymentAmount: m.paymentAmount,
    };
  }
}
