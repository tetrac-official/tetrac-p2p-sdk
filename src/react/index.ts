/**
 * @tetrac/p2p-sdk/react — client-side React hooks for E2E encrypted chat.
 *
 * Import from `@tetrac/p2p-sdk/react`. The built bundle is marked `"use client"`
 * (added by the build); the framework-neutral core lives at `@tetrac/p2p-sdk`.
 */

export {
  useEncryptionKeys,
  type UseEncryptionKeysOptions,
  type UseEncryptionKeysResult,
} from "./useEncryptionKeys.js";

export {
  useE2EChat,
  type UseE2EChatOptions,
  type UseE2EChatResult,
} from "./useE2EChat.js";

// Re-export the most useful core types so consumers can stay on one import path.
export type {
  Transport,
  RawMessage,
  P2PIdentity,
  DecodedMessage,
} from "../transport.js";
export type { BoxKeyPair, SignMessage } from "../crypto.js";
