---
name: p2p-messaging
description: Integrate @tetrac/p2p-sdk — transport-agnostic peer-to-peer end-to-end encrypted messaging (NaCl Box / X25519) — into a Next.js / React app. Use when adding E2E encrypted chat/DMs to a Next.js frontend, deriving an encryption keypair from a wallet signature, implementing the SDK's pluggable Transport over a REST/WebSocket/Solana backend, or wiring the useEncryptionKeys / useE2EChat hooks. Triggers — "add encrypted chat", "p2p messaging", "@tetrac/p2p-sdk", "useE2EChat", "implement a Transport", "end-to-end encrypted DMs in Next.js", "wallet-based message encryption".
---

# Integrating @tetrac/p2p-sdk into a Next.js / React app

## Overview

`@tetrac/p2p-sdk` is a **transport-agnostic, end-to-end encrypted messaging** library. It owns ALL
crypto (NaCl Box: X25519 key agreement + XSalsa20 cipher + Poly1305 MAC) and a tiny wire format; you
own the **backend** by implementing one small `Transport` interface. The SDK never touches the
network and has **zero** Solana/Anchor (or any backend) dependencies — its only runtime dep is
`tweetnacl`.

**The mental model — keep this straight or nothing else makes sense:**

```
 wallet.signMessage ──▶ deriveEncryptionKeypair ──▶ X25519 keypair (in browser memory only)
                                                          │
 P2PChatClient / useE2EChat ── encrypt / decrypt / key-exchange ──┤
                                                          ▼
 Transport (YOU implement) ── moves opaque strings ──▶ REST / WebSocket / Solana / …
```

- The SDK produces/consumes opaque `content` strings with typed prefixes: `PUBKEY:` (key exchange),
  `ENC:{nonce}:{cipher}` (encrypted body), `PLAIN:{text}` (unencrypted fallback).
- A `Transport` **only moves those strings**. It must never inspect, parse, or modify them, and it
  never sees plaintext or secret keys.
- `chatId` is just a `string`. You decide how to derive it.
- All React hooks are **client-only** (wallet signing + WebCrypto live in the browser).

## When to use this skill

Adding encrypted chat / DMs to a Next.js or React app, implementing a `Transport` adapter for the
SDK, deriving keys from a wallet signature, or wiring `useEncryptionKeys` / `useE2EChat`.

---

## Step 1 — Install

```bash
npm install @tetrac/p2p-sdk
# react + react-dom are optional peers — already present in any Next.js app.
# Only needed at runtime for the @tetrac/p2p-sdk/react entry.
```

Requirements: **WebCrypto `SubtleCrypto`** must exist — true in every browser and Node ≥ 18. If you
call core crypto in an older/edge runtime without `globalThis.crypto.subtle`, derivation throws a
clear error. Key derivation happens in a client effect, so SSR is safe (the keypair simply doesn't
exist on the server).

### Local development (consuming the SDK before it's published)

If the SDK lives as a sibling folder, add a `file:` dependency:

```jsonc
// app/package.json
{ "dependencies": { "@tetrac/p2p-sdk": "file:../tetrac-p2p-sdk" } }
```

Build the SDK (`npm run build`, or `npm run dev` to watch) then `npm install` in the app.

> **Turbopack trap (Next.js 16+):** a `file:` dep may be symlinked outside the app's filesystem
> root, surfacing as a misleading `Module not found: Can't resolve '@tetrac/p2p-sdk/react'` or
> `Symlink … points out of the filesystem root`. Fix by setting `turbopack.root` /
> `outputFileTracingRoot` to the common parent dir, or prefer a pnpm/npm **workspace** over `file:`.
> (See the `local-node-sdk-in-nextjs` / `node-workspaces` skills.)

---

## Step 2 — Implement a `Transport` (this is the real work)

The SDK is useless without a backend adapter. Implement this contract:

```ts
interface Transport {
  // Persist `content` verbatim at `messageIndex` in `chatId`. Returns a transport id (e.g. a tx sig / row id).
  sendMessage(args: {
    chatId: string; messageIndex: number; content: string;
    isPayment?: boolean; paymentAmount?: number;
  }): Promise<{ id: string }>;

  // Fetch all messages for a chat, ORDERED BY messageIndex ASCENDING.
  getMessages(chatId: string): Promise<RawMessage[]>;

  // OPTIONAL — create the chat container before the first message.
  createChat?(args: { chatId: string; peer: string }): Promise<{ id: string }>;

  // OPTIONAL — compute the next free index. Defaults to max(messageIndex)+1.
  getNextMessageIndex?(chatId: string): Promise<number>;
}

interface RawMessage {
  messageIndex: number;   // zero-based; determines ordering + the next free slot
  sender: string;         // MUST be the authenticated identity of who wrote it (see security note)
  content: string;        // the opaque PUBKEY:/ENC:/PLAIN: string — do NOT touch it
  timestamp?: number;
  isPayment?: boolean; paymentAmount?: number; // optional, passed through untouched
}
```

**Hard rules (correctness + security depend on these):**

1. **`content` is opaque.** Store and return it byte-for-byte. Never parse, trim, re-encode, or
   "sanitize" it — that breaks decryption.
2. **`getMessages` returns ascending by `messageIndex`.** Key-exchange and most-recent-wins peer-key
   resolution assume ordering.
3. **`sender` must be authenticated by the backend.** The SDK uses `sender` to tell "me" from "peer"
   and to pin the peer key. If your backend lets anyone claim any `sender`, a third party can inject a
   `PUBKEY:` and MITM the session (see Step 4). A backend that cryptographically binds the writer
   (e.g. a 2-party on-chain PDA, or a server that authenticates the wallet) gives you real peer
   authentication; a permissive relay does not.
4. **Message-index races:** the default `max(index)+1` can collide if two clients send concurrently.
   Prefer a backend that assigns/rejects the index atomically and expose it via `getNextMessageIndex`.

### Reference: a REST transport

```ts
import type { Transport, RawMessage, SendMessageArgs } from "@tetrac/p2p-sdk";

export class RestTransport implements Transport {
  constructor(private baseUrl: string, private authToken: string) {}

  private headers() {
    return { "Content-Type": "application/json", Authorization: `Bearer ${this.authToken}` };
  }

  async sendMessage(args: SendMessageArgs): Promise<{ id: string }> {
    const res = await fetch(`${this.baseUrl}/chats/${encodeURIComponent(args.chatId)}/messages`, {
      method: "POST",
      headers: this.headers(),
      body: JSON.stringify({
        messageIndex: args.messageIndex,
        content: args.content,              // opaque — stored as-is
        isPayment: args.isPayment ?? false,
        paymentAmount: args.paymentAmount ?? 0,
      }),
    });
    if (!res.ok) throw new Error(`sendMessage failed: ${res.status}`);
    const { id } = await res.json();
    return { id };
  }

  async getMessages(chatId: string): Promise<RawMessage[]> {
    const res = await fetch(`${this.baseUrl}/chats/${encodeURIComponent(chatId)}/messages`, {
      headers: this.headers(),
    });
    if (!res.ok) throw new Error(`getMessages failed: ${res.status}`);
    const rows = await res.json();
    // The server stamps `sender` from the authenticated session — never trust a client-supplied sender.
    return (rows as RawMessage[]).sort((a, b) => a.messageIndex - b.messageIndex);
  }

  // Optional: let the server assign the next index atomically to avoid races.
  async getNextMessageIndex(chatId: string): Promise<number> {
    const res = await fetch(`${this.baseUrl}/chats/${encodeURIComponent(chatId)}/next-index`, {
      headers: this.headers(),
    });
    if (!res.ok) throw new Error(`getNextMessageIndex failed: ${res.status}`);
    return (await res.json()).nextIndex as number;
  }
}
```

- **WebSocket / realtime backends:** implement the same two required methods; feed pushed messages
  into a local cache that `getMessages` reads, and set `pollIntervalMs: 0` on `useE2EChat` to disable
  polling.
- **Solana / on-chain:** a full reference adapter ships in the SDK repo at
  `examples/solana-transport.ts` (documentation only — not in the published package).
- **Prototyping / tests:** the SDK exports `InMemoryTransport` (a `Map`-backed double). Don't ship it.

---

## Step 3 — Wire the React hooks (the common path)

Everything below is **client-side**. Put it in a `"use client"` component.

```tsx
"use client";
import { useEncryptionKeys, useE2EChat } from "@tetrac/p2p-sdk/react";
import { useMemo } from "react";
import { RestTransport } from "@/lib/rest-transport";

export function EncryptedChat({
  myAddress, peerAddress, signMessage, authToken,
}: {
  myAddress: string | null;            // wallet address; null until connected
  peerAddress: string;                 // the other party's wallet address
  signMessage: (m: Uint8Array) => Promise<Uint8Array>; // wallet adapter signMessage
  authToken: string;
}) {
  // 1) Derive the X25519 keypair from a wallet signature (runs in an effect; never persisted).
  const { identity, ready } = useEncryptionKeys({ address: myAddress, signMessage });

  // 2) One stable transport instance.
  const transport = useMemo(() => new RestTransport("/api", authToken), [authToken]);

  // 3) Derive a deterministic chatId both parties agree on (order-independent — see below).
  const chatId = useMemo(
    () => (myAddress ? [myAddress, peerAddress].sort().join(":") : null),
    [myAddress, peerAddress],
  );

  // 4) Managed chat: auto key-publish, polling, and an encrypting `send`.
  const { messages, send, peerKeyFound, loading, error } = useE2EChat({
    transport,
    identity,
    chatId,
    peer: peerAddress,        // PIN the peer — only this sender's PUBKEY is trusted (see Step 4)
    pollIntervalMs: 30_000,   // default; set 0 to disable (e.g. WebSocket push)
    // allowPlaintextFallback: false,  // uncomment to NEVER send readable plaintext
  });

  if (!ready) return <p>Unlock your wallet to start an encrypted chat.</p>;
  if (error) return <p>Chat error: {error.message}</p>;

  return (
    <div>
      {!peerKeyFound && (
        <p>⚠️ Peer hasn't shared a key yet — messages send as readable plaintext until they do.</p>
      )}
      {messages
        .filter((m) => !m.isKeyExchange)                 // hide PUBKEY: handshake rows
        .map((m) => (
          <p key={m.messageIndex}>
            {m.isMe ? "You" : "Them"}: {m.decrypted ?? "🔒 unable to decrypt"}
            {m.isPlaintext && " (sent unencrypted)"}
          </p>
        ))}
      <button onClick={() => send("hello 🔒")} disabled={loading}>Send</button>
    </div>
  );
}
```

What the hooks do for you:

- **`useEncryptionKeys({ address, signMessage, context? })`** → `{ keypair, identity, ready, loading,
  error }`. Re-derives only when `address`/`context` change; keeps `signMessage` in a ref so wallet
  adapters re-creating it don't re-trigger signing. The secret key lives in component memory only.
- **`useE2EChat({ transport, identity, chatId, peer?, pollIntervalMs?, autoPublishKey?, scanLimit?,
  allowPlaintextFallback? })`** → `{ messages, send, peerKeyFound, ready, loading, error, refresh }`.
  On open it ensures the chat + publishes your key, then polls. `send(text)` encrypts when the peer
  key is known, otherwise falls back to `PLAIN:` (unless disabled) and refreshes.

Each `DecodedMessage` carries: `decrypted` (plaintext or `null`), `isMe`, `isEncrypted`,
`isPlaintext`, `isKeyExchange`, `sender`, `messageIndex`, `timestamp?`, and `isPayment?/paymentAmount?`.

---

## Step 4 — Security checklist (do not skip)

This SDK is a **v0.1.1 audited baseline**. The crypto is sound against eavesdroppers, but you must
integrate it correctly and understand what it does NOT provide.

- ✅ **Pin the peer.** Pass `peer: peerWalletAddress` to `useE2EChat` (or `peerAddress` to
  `P2PChatClient`). Without it, key exchange adopts the most recent `PUBKEY:` from *any* sender — on a
  permissive transport a third party can inject a key and MITM. Pinning trusts only that sender.
- ✅ **Authenticate `sender` in your transport** (Step 2, rule 3). Pinning only helps if the backend
  can't be made to lie about who sent a message.
- ⚠️ **Plaintext fallback is ON by default** (`allowPlaintextFallback: true`). Messages sent *before*
  the peer publishes a key go out as readable `PLAIN:`. Set `allowPlaintextFallback: false` to make
  `send` throw instead, and gate the UI on `peerKeyFound`.
- ⚠️ **Known limitations deferred to a v0.2 hardening release** — do not rely on this version where
  these matter:
  | ID | Limitation |
  |----|------------|
  | W-1 | **No forward secrecy** — one static keypair per wallet; a key leak decrypts all past/future messages. |
  | W-2 | **No key rotation.** |
  | W-3 | **Plaintext fallback** before key exchange (disable as above). |
  | W-4 | **No memory zeroing** of secret keys on unmount/lock. |
  | W-5 | SHA-256 KDF, not HKDF (no salt/domain separation). |
  | W-6 | Peer-key cache has no TTL (cleared only on a new client). |
- ✅ **Never persist or log the keypair / `identity`.** It's deterministic — re-derive from the wallet
  signature on demand. Don't put it in `localStorage`, cookies, server logs, or analytics.

See `SECURITY.md` and `audit/v0.1.0.md` in the SDK repo for the full threat model.

---

## Core (non-React) usage

For server/CLI/non-React contexts, drive `P2PChatClient` directly:

```ts
import { deriveEncryptionKeypair, P2PChatClient } from "@tetrac/p2p-sdk";
import { RestTransport } from "./rest-transport";

const keypair = await deriveEncryptionKeypair(address, wallet.signMessage);
const client = new P2PChatClient({
  transport: new RestTransport("/api", token),
  identity: { address, keypair },
  peerAddress,                     // pin the peer
  // allowPlaintextFallback: false,
  // scanLimit: 60,                // messages scanned to locate the peer key
});

await client.ensureChat(chatId, peerAddress); // creates chat (if supported) + publishes your key
const { encrypted } = await client.send(chatId, "gm 🔒");
const messages = await client.getMessages(chatId); // DecodedMessage[]
```

Useful methods: `publishMyKey`, `hasPublishedMyKey`, `getPeerKey(chatId, { force?, peerAddress? })`,
`clearPeerKeyCache(chatId?)`, `getNextMessageIndex(chatId)`, `decode(rawMessage, peerKey)`.

Low-level primitives (if you're not using the client): `encryptMessage(text, mySecretKey,
peerPublicKey)` → `"ENC:…"`, `decryptMessage(wire, peerPublicKey, mySecretKey)` → `string | null`,
plus wire helpers `formatPubkeyMessage` / `parsePubkeyMessage` / `isEncryptedMessage` / etc. and
`toBase64` / `fromBase64`.

---

## Deriving a `chatId`

`chatId` is any string both parties compute identically. For a two-party DM, derive it from the two
wallet addresses **order-independently** so each side lands on the same id:

```ts
const chatId = [myAddress, peerAddress].sort().join(":");
```

For an on-chain/numeric backend, use your existing chat id stringified. Keep it stable for the life
of the conversation.

---

## Common pitfalls

- **"Module not found: Can't resolve '@tetrac/p2p-sdk/react'"** with a `file:` dep on Next 16+ →
  Turbopack filesystem-root symlink issue. Set `turbopack.root`/`outputFileTracingRoot`, or use a
  workspace. (`local-node-sdk-in-nextjs` skill.)
- **Hooks throw "can only be used in a Client Component"** → add `"use client"` at the top of the file
  importing from `@tetrac/p2p-sdk/react`.
- **"SubtleCrypto is unavailable"** → you're calling core crypto in a runtime without
  `globalThis.crypto.subtle`. Run it client-side or on Node ≥ 18.
- **Messages never decrypt (`decrypted` is `null`)** → the transport mangled `content` (re-encoded,
  trimmed, JSON-double-escaped), `getMessages` isn't sorted ascending, or you're decrypting with the
  wrong peer key (peer never published, or pinning excluded their `sender`).
- **`peerKeyFound` stays false** → the peer hasn't published a `PUBKEY:` yet, or your `peer` pin
  doesn't match the `sender` value the transport stamps on the peer's messages.
- **Duplicate / overwritten messages under load** → default `max(index)+1` race; implement
  `getNextMessageIndex` to have the backend assign the index atomically.
- **Two React copies / "Invalid hook call"** → the SDK declares `react`/`react-dom` as peers; make
  sure the app resolves a single React instance (`node-workspaces` skill).

---

## Definition of done

1. `@tetrac/p2p-sdk` installed; app builds and dev-runs.
2. A `Transport` implemented over your real backend, honoring the four hard rules (opaque content,
   ascending order, authenticated `sender`, race-safe index).
3. `useEncryptionKeys` + `useE2EChat` wired in a `"use client"` component, with the **peer pinned**.
4. A deliberate decision on `allowPlaintextFallback` and a UI that surfaces `peerKeyFound` /
   `isPlaintext` so users aren't misled about encryption state.
5. The keypair is never persisted or logged.
6. The W-1…W-6 limitations are acceptable for your threat model (or you've chosen to wait for v0.2).
