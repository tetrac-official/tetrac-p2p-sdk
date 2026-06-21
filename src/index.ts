/**
 * @tetrac/p2p-sdk — transport-agnostic P2P end-to-end encrypted messaging.
 *
 * Core entry (framework-neutral). For React/Next.js hooks import from
 * `@tetrac/p2p-sdk/react`.
 *
 * @packageDocumentation
 */

// Crypto primitives
export {
  deriveEncryptionKeypair,
  encryptMessage,
  decryptMessage,
  toBase64,
  fromBase64,
  DEFAULT_KEY_DERIVATION_CONTEXT,
  type BoxKeyPair,
  type SignMessage,
} from "./crypto.js";

// Wire-format protocol helpers
export {
  PREFIX_PUBKEY,
  PREFIX_ENC,
  PREFIX_PLAIN,
  formatPubkeyMessage,
  parsePubkeyMessage,
  isPubkeyMessage,
  isEncryptedMessage,
  formatPlaintextMessage,
  isPlaintextMessage,
  parsePlaintextMessage,
} from "./protocol.js";

// Transport contract + types
export type {
  Transport,
  RawMessage,
  SendMessageArgs,
  P2PIdentity,
  DecodedMessage,
} from "./transport.js";

// Orchestration client
export {
  P2PChatClient,
  type P2PChatClientOptions,
  type SendResult,
  type Logger,
} from "./client.js";

// Reference / test transport
export { InMemoryTransport } from "./memory-transport.js";
