/**
 * useE2EChat — manage one end-to-end encrypted chat: builds a
 * {@link P2PChatClient}, publishes the caller's key, polls for new messages,
 * and exposes a `send` that encrypts automatically.
 *
 * Polling defaults to 30s (matching the audited app). Everything is client-side.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { P2PChatClient } from "../client.js";
import type { Transport, P2PIdentity, DecodedMessage } from "../transport.js";

export interface UseE2EChatOptions {
  transport: Transport;
  /** Caller identity (from {@link useEncryptionKeys}). Null until ready. */
  identity: P2PIdentity | null;
  /** Chat id. Null disables the hook (no polling, no client). */
  chatId: string | null;
  /**
   * The peer's address. Used to create the chat (if the transport implements
   * `createChat`) AND to pin key exchange: when set, only this sender's
   * `PUBKEY:` is trusted as the peer key (recommended — see
   * {@link P2PChatClientOptions.peerAddress}).
   */
  peer?: string;
  /** Poll interval in ms. Default 30000. Set `0` to disable polling. */
  pollIntervalMs?: number;
  /** Publish our key + ensure the chat on open. Default `true`. */
  autoPublishKey?: boolean;
  /** Forwarded to {@link P2PChatClient}. */
  scanLimit?: number;
  /** Forwarded to {@link P2PChatClient}. Default `true`. */
  allowPlaintextFallback?: boolean;
}

export interface UseE2EChatResult {
  messages: DecodedMessage[];
  /** Encrypt + send a message, then refresh. */
  send: (plaintext: string) => Promise<void>;
  /** True once the peer's encryption key has been located. */
  peerKeyFound: boolean;
  /** True when identity + chatId are set (the chat is usable). */
  ready: boolean;
  /** True during the initial load / key publication. */
  loading: boolean;
  error: Error | null;
  /** Manually re-fetch now (also restarts nothing). */
  refresh: () => void;
}

export function useE2EChat(options: UseE2EChatOptions): UseE2EChatResult {
  const {
    transport,
    identity,
    chatId,
    peer,
    pollIntervalMs = 30000,
    autoPublishKey = true,
    scanLimit,
    allowPlaintextFallback,
  } = options;

  const [messages, setMessages] = useState<DecodedMessage[]>([]);
  const [peerKeyFound, setPeerKeyFound] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<Error | null>(null);

  const client = useMemo(
    () =>
      identity
        ? new P2PChatClient({
            transport,
            identity,
            peerAddress: peer,
            scanLimit,
            allowPlaintextFallback,
          })
        : null,
    [transport, identity, peer, scanLimit, allowPlaintextFallback],
  );

  // Keep the active client in a ref for the polling closure / send callback.
  const clientRef = useRef<P2PChatClient | null>(client);
  clientRef.current = client;

  const refresh = useCallback(async () => {
    const c = clientRef.current;
    if (!c || !chatId) return;
    try {
      const peerKey = await c.getPeerKey(chatId);
      setPeerKeyFound(peerKey !== null);
      setMessages(await c.getMessages(chatId));
      setError(null);
    } catch (err: unknown) {
      setError(err instanceof Error ? err : new Error(String(err)));
    }
  }, [chatId]);

  const send = useCallback(
    async (plaintext: string) => {
      const c = clientRef.current;
      if (!c || !chatId)
        throw new Error("@tetrac/p2p-sdk: chat not ready (missing identity or chatId)");
      await c.send(chatId, plaintext);
      await refresh();
    },
    [chatId, refresh],
  );

  useEffect(() => {
    const c = client;
    if (!c || !chatId) {
      setMessages([]);
      setPeerKeyFound(false);
      return;
    }

    let cancelled = false;
    let interval: ReturnType<typeof setInterval> | undefined;

    // Fire-and-forget: the effect body can't be async, so the promise is
    // intentionally not awaited (cleanup is handled via `cancelled` + clearInterval).
    void (async () => {
      setLoading(true);
      try {
        if (autoPublishKey) await c.ensureChat(chatId, peer);
        if (!cancelled) await refresh();
      } catch (err: unknown) {
        if (!cancelled) setError(err instanceof Error ? err : new Error(String(err)));
      } finally {
        if (!cancelled) setLoading(false);
      }

      if (!cancelled && pollIntervalMs > 0) {
        interval = setInterval(refresh, pollIntervalMs);
      }
    })();

    return () => {
      cancelled = true;
      if (interval) clearInterval(interval);
    };
    // `peer` is intentionally excluded: it only matters for the one-time
    // ensureChat and shouldn't restart polling if it changes identity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, chatId, pollIntervalMs, autoPublishKey, refresh]);

  return {
    messages,
    send,
    peerKeyFound,
    ready: client !== null && chatId !== null,
    loading,
    error,
    refresh: () => {
      void refresh();
    },
  };
}
