import { defineConfig } from "tsup";

export default defineConfig({
  entry: {
    index: "src/index.ts",
    "core/bls/index": "src/core/bls/index.ts",
    "core/erc4337/index": "src/core/erc4337/index.ts",
    "auth/passkey/index": "src/auth/passkey/index.ts",
    "auth/hardware/index": "src/auth/hardware/index.ts",
    "server/index": "src/server/index.ts",
    // Small standalone entry: Workers consumers import `@aastar/airaccount/kms-fetch`
    // without dragging in the whole server barrel (axios / node:crypto / viem).
    "kms-fetch": "src/server/services/kms-ceremony-client.ts",
  },
  format: ["cjs", "esm"],
  dts: true,
  // Keep mutable defaults and constructors local to each existing entry.
  splitting: false,
  sourcemap: true,
  clean: true,
  minify: false, // Keep readable for debugging initially
  treeshake: true,
  external: ["ethers", "@simplewebauthn/browser", "@ledgerhq/hw-transport-webhid", "@ledgerhq/hw-app-eth"],
});
