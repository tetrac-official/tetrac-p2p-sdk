// @ts-check
import js from "@eslint/js";
import tseslint from "typescript-eslint";
import reactHooks from "eslint-plugin-react-hooks";
import prettier from "eslint-config-prettier";

export default tseslint.config(
  // Not linted: build output, coverage, deps, and the @ts-nocheck Solana reference
  // adapter (it imports peer deps the SDK deliberately does not have).
  { ignores: ["dist/**", "coverage/**", "node_modules/**", "examples/**", "**/*.config.{ts,js}"] },

  js.configs.recommended,

  // Type-aware linting for the shipped source and the tests.
  {
    files: ["src/**/*.ts", "test/**/*.ts"],
    extends: [...tseslint.configs.recommendedTypeChecked],
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    plugins: { "react-hooks": reactHooks },
    rules: {
      // The reason this whole setup is worth it: enforce the rules the hooks assume.
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "warn",
      // High-value for an async crypto/transport SDK.
      "@typescript-eslint/no-floating-promises": "error",
      // Allow async callbacks passed to void-returning APIs (e.g. setInterval(refresh)).
      "@typescript-eslint/no-misused-promises": [
        "error",
        { checksVoidReturn: { arguments: false } },
      ],
      // Transport / SignMessage impls are async by interface contract — an `async`
      // method that happens to be synchronous is correct, not a smell.
      "@typescript-eslint/require-await": "off",
      // Allow inline `typeof import(...)` types (needed in vi.mock factories).
      "@typescript-eslint/consistent-type-imports": ["error", { disallowTypeAnnotations: false }],
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrorsIgnorePattern: "^_" },
      ],
    },
  },

  // Tests do realm/mocking gymnastics — relax the type-safety noise that implies.
  {
    files: ["test/**/*.ts"],
    rules: {
      "@typescript-eslint/no-non-null-assertion": "off",
      "@typescript-eslint/no-explicit-any": "off",
      "@typescript-eslint/no-unsafe-assignment": "off",
      "@typescript-eslint/no-unsafe-member-access": "off",
      "@typescript-eslint/no-unsafe-call": "off",
      "@typescript-eslint/no-unsafe-argument": "off",
      "@typescript-eslint/no-unsafe-return": "off",
    },
  },

  // Must be last: turn off stylistic rules that would conflict with Prettier.
  prettier,
);
