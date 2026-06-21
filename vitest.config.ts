import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["test/**/*.test.ts"],
    globals: false,
    coverage: {
      provider: "v8",
      reporter: ["text", "html", "lcov"],
      include: ["src/**/*.ts"],
      // index.ts = pure re-export barrels; transport.ts = type-only declarations
      // (no executable code). The browser base64 branch in crypto.ts and the built
      // bundle are exercised in child processes, which v8 can't instrument here.
      exclude: ["src/**/index.ts", "src/transport.ts"],
      thresholds: {
        statements: 90,
        branches: 85,
        functions: 90,
        lines: 90,
      },
    },
  },
});
