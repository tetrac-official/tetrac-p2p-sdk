/**
 * InMemoryTransport — a zero-dependency {@link Transport} that keeps messages
 * in a `Map`. Useful for tests, demos, and local prototyping before wiring a
 * real backend (Solana, WebSocket, REST).
 *
 * Shape a real adapter the same way: turn `sendMessage` into a write and
 * `getMessages` into an ordered read of opaque strings.
 */

import type { Transport, RawMessage, SendMessageArgs } from "./transport.js";

export class InMemoryTransport implements Transport {
  /** chatId -> messages (ordered by messageIndex). */
  private readonly chats = new Map<string, RawMessage[]>();

  /** Address used as the `sender` on writes. Set per logical participant. */
  constructor(private sender: string) {}

  /** Point this transport at a different sender (e.g. to simulate another participant on a shared store). */
  withSender(sender: string): InMemoryTransport {
    const t = new InMemoryTransport(sender);
    // Share the same underlying store so participants see each other's messages.
    (t as unknown as { chats: Map<string, RawMessage[]> }).chats = this.chats;
    return t;
  }

  async sendMessage(args: SendMessageArgs): Promise<{ id: string }> {
    const list = this.chats.get(args.chatId) ?? [];
    list.push({
      messageIndex: args.messageIndex,
      sender: this.sender,
      content: args.content,
      timestamp: list.length, // deterministic, monotonic — avoids Date.now in tests
      isPayment: args.isPayment,
      paymentAmount: args.paymentAmount,
    });
    list.sort((a, b) => a.messageIndex - b.messageIndex);
    this.chats.set(args.chatId, list);
    return { id: `mem-${args.chatId}-${args.messageIndex}` };
  }

  async getMessages(chatId: string): Promise<RawMessage[]> {
    // Return copies so callers can't mutate the store.
    return (this.chats.get(chatId) ?? []).map((m) => ({ ...m }));
  }
}
