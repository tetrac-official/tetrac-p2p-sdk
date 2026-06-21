// @ts-nocheck — reference only. Requires the consumer's Solana deps
// (@solana/web3.js, @coral-xyz/anchor) which the SDK deliberately does NOT
// depend on. Not part of the published package (see "files" in package.json).

/**
 * Reference: implement `Transport` over a Solana program (the Shyft.lol
 * `shadowspace` program). This adapts the existing on-chain calls from
 * `src/lib/program.ts` to the SDK's transport contract.
 *
 * The SDK handles ALL crypto and the PUBKEY/ENC/PLAIN wire format. This adapter
 * only moves opaque `content` strings to/from chain — it never inspects them.
 *
 * Usage in your app:
 *
 *   import { P2PChatClient, deriveEncryptionKeypair } from "@tetrac/p2p-sdk";
 *   import { SolanaTransport } from "./solana-transport";
 *
 *   const keypair = await deriveEncryptionKeypair(wallet.publicKey.toBase58(), wallet.signMessage);
 *   const transport = new SolanaTransport(program, connection);
 *   const client = new P2PChatClient({ transport, identity: { address: wallet.publicKey.toBase58(), keypair } });
 *
 *   const chatId = String(deriveChatId(me, peer)); // your existing numeric chat id, as a string
 *   await client.ensureChat(chatId, peer.toBase58());
 *   await client.send(chatId, "gm");
 *   const messages = await client.getMessages(chatId);
 */

import type { Transport, RawMessage, SendMessageArgs } from "@tetrac/p2p-sdk";
import { BN, BorshCoder } from "@coral-xyz/anchor";
import { PublicKey } from "@solana/web3.js";

// Your existing program wrapper / Anchor Program instance.
type ShadowspaceProgram = any;
type Connection = any;

export class SolanaTransport implements Transport {
  constructor(
    private program: ShadowspaceProgram,
    private connection: Connection,
    private idl: unknown,
  ) {}

  async sendMessage(args: SendMessageArgs): Promise<{ id: string }> {
    // Mirrors program.ts `sendMessageSimple` — the SDK already built `content`
    // (PUBKEY:/ENC:/PLAIN:). We just store the string on-chain.
    const id = await this.program.sendMessageSimple(
      Number(args.chatId),
      args.messageIndex,
      args.content,
      args.isPayment ?? false,
      args.paymentAmount ?? 0,
    );
    return { id };
  }

  async getMessages(chatId: string): Promise<RawMessage[]> {
    // Mirrors program.ts `getMessagesForChat`: scan Message PDAs and decode.
    const coder = new BorshCoder(this.idl as any);
    const out: RawMessage[] = [];
    let consecutiveMisses = 0;
    for (let i = 0; i < 100; i++) {
      const [pda] = this.getMessagePda(Number(chatId), i);
      const acc = await this.connection.getAccountInfo(pda, "confirmed");
      if (!acc) {
        if (++consecutiveMisses >= 5) break;
        continue;
      }
      consecutiveMisses = 0;
      const msg = coder.accounts.decode("Message", acc.data);
      out.push({
        messageIndex: i,
        sender: msg.sender.toBase58(),
        content: msg.content as string,
        timestamp: Number(msg.timestamp),
        isPayment: msg.isPayment ?? false,
        paymentAmount: Number(msg.paymentAmount ?? 0),
      });
    }
    return out;
  }

  async createChat(args: { chatId: string; peer: string }): Promise<{ id: string }> {
    const id = await this.program.createChat(Number(args.chatId), new PublicKey(args.peer));
    return { id };
  }

  // Optional: read the next free index directly instead of inferring it.
  async getNextMessageIndex(chatId: string): Promise<number> {
    for (let i = 0; i < 100; i++) {
      const [pda] = this.getMessagePda(Number(chatId), i);
      const acc = await this.connection.getAccountInfo(pda, "confirmed");
      if (!acc) return i;
    }
    return 100;
  }

  private getMessagePda(chatId: number, messageIndex: number): [PublicKey, number] {
    return PublicKey.findProgramAddressSync(
      [
        Buffer.from("message"),
        new BN(chatId).toArrayLike(Buffer, "le", 8),
        new BN(messageIndex).toArrayLike(Buffer, "le", 8),
      ],
      this.program.programId,
    );
  }
}
