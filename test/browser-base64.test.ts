/**
 * Covers the BROWSER base64 fallback (`btoa`/`atob`) in `toBase64`/`fromBase64`.
 *
 * That branch is gated by a module-level `hasBuffer` const, so it only runs when
 * `globalThis.Buffer` is absent at import time. Stubbing `Buffer` in-process
 * isn't possible under vitest (its worker RPC serializes with `Buffer`), so we
 * run the BUILT bundle in a clean child Node process with `Buffer` removed.
 *
 * Skips automatically if `dist/` hasn't been built (run `npm run build` first).
 */

import { describe, it, expect } from "vitest";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { execFileSync } from "node:child_process";

const distEntry = resolve(process.cwd(), "dist/index.js");

describe("base64 browser fallback (btoa/atob path, built bundle)", () => {
  it.skipIf(!existsSync(distEntry))(
    "round-trips bytes when Buffer is unavailable (run `npm run build` to enable)",
    () => {
      const url = pathToFileURL(distEntry).href;
      const script = `
globalThis.Buffer = undefined; // force the btoa/atob branch at module eval
const eq = (x, y) => x.length === y.length && x.every((v, i) => v === y[i]);
const { toBase64, fromBase64 } = await import(${JSON.stringify(url)});
if (typeof globalThis.Buffer !== "undefined") throw new Error("Buffer not removed");
const bytes = Uint8Array.from([0, 1, 2, 250, 251, 255, 128, 64, 255, 0, 65, 200, 199, 7]);
const s = toBase64(bytes);
// Produced string must be valid standard base64 (native atob decodes it back).
const viaAtob = Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
if (!eq(viaAtob, bytes)) throw new Error("toBase64 produced wrong base64: " + s);
// And it must round-trip through the atob branch of fromBase64.
if (!eq(fromBase64(s), bytes)) throw new Error("round-trip failed");
// Empty-input edges on the browser path.
if (toBase64(Uint8Array.from([])) !== "") throw new Error("empty encode");
if (fromBase64("").length !== 0) throw new Error("empty decode");
console.log("OK");
`;
      const out = execFileSync(process.execPath, ["--input-type=module", "-e", script], {
        encoding: "utf8",
      });
      expect(out.trim().endsWith("OK")).toBe(true);
    },
  );
});
