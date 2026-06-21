import { defineConfig } from "tsup";
import { readFile, writeFile } from "node:fs/promises";

// JS outputs of the React entry that must be marked as Client Components.
const CLIENT_OUTPUTS = ["dist/react/index.js", "dist/react/index.cjs"];

// esbuild strips module-level directives ("use client") when bundling, so we
// re-add the authoritative directive to the React outputs after the build.
// The core entry intentionally has none — it must stay importable from React
// Server Components.
async function prependUseClient() {
  for (const file of CLIENT_OUTPUTS) {
    const code = await readFile(file, "utf8");
    if (!code.startsWith('"use client"') && !code.startsWith("'use client'")) {
      await writeFile(file, `"use client";\n${code}`);
    }
  }
}

export default defineConfig({
  entry: {
    index: "src/index.ts",
    "react/index": "src/react/index.ts",
  },
  format: ["esm", "cjs"],
  dts: true,
  sourcemap: true,
  clean: true,
  treeshake: true,
  // Keep each entry self-contained so the React bundle is a standalone module.
  splitting: false,
  onSuccess: prependUseClient,
});
