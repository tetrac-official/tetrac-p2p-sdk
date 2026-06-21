/**
 * useEncryptionKeys — derive and hold the X25519 keypair / identity for the
 * current wallet, client-side only.
 *
 * Derivation requires a wallet signature, so it runs in an effect (not during
 * render) and re-runs only when `address` changes. The secret key lives in
 * component memory and is never persisted.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { deriveEncryptionKeypair, DEFAULT_KEY_DERIVATION_CONTEXT } from "../crypto.js";
import type { BoxKeyPair, SignMessage } from "../crypto.js";
import type { P2PIdentity } from "../transport.js";

export interface UseEncryptionKeysOptions {
  /** Wallet address. Pass `null`/`undefined` until the wallet is connected. */
  address?: string | null;
  /** Wallet signing function (e.g. wallet adapter `signMessage`). */
  signMessage?: SignMessage;
  /** Key-derivation domain string. Defaults to {@link DEFAULT_KEY_DERIVATION_CONTEXT}. */
  context?: string;
}

export interface UseEncryptionKeysResult {
  keypair: BoxKeyPair | null;
  identity: P2PIdentity | null;
  /** True once derivation has succeeded for the current address. */
  ready: boolean;
  /** True while a derivation (wallet signature) is in flight. */
  loading: boolean;
  error: Error | null;
}

export function useEncryptionKeys(options: UseEncryptionKeysOptions): UseEncryptionKeysResult {
  const { address, signMessage, context = DEFAULT_KEY_DERIVATION_CONTEXT } = options;
  const [keypair, setKeypair] = useState<BoxKeyPair | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<Error | null>(null);

  // Keep the latest signMessage without retriggering derivation when its
  // identity changes between renders (wallet adapters often re-create it).
  const signRef = useRef<SignMessage | undefined>(signMessage);
  signRef.current = signMessage;

  useEffect(() => {
    let cancelled = false;

    if (!address || !signRef.current) {
      setKeypair(null);
      setError(null);
      return;
    }

    setLoading(true);
    setError(null);
    deriveEncryptionKeypair(address, signRef.current, context)
      .then((kp) => {
        if (!cancelled) setKeypair(kp);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setKeypair(null);
          setError(err instanceof Error ? err : new Error(String(err)));
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [address, context]);

  const identity = useMemo<P2PIdentity | null>(
    () => (address && keypair ? { address, keypair } : null),
    [address, keypair],
  );

  return { keypair, identity, ready: identity !== null, loading, error };
}
