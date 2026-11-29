import path from "node:path";
import type { NextConfig } from "next";

const config: NextConfig = {
  reactStrictMode: true,
  // This app lives in a pnpm workspace; without this, Next can pick up an
  // unrelated lockfile higher up the filesystem as the workspace root.
  outputFileTracingRoot: path.join(import.meta.dirname, "../../"),
  // @fincrew/schema ships TypeScript source; it is the single definition of the
  // API shapes shared with the gateway, so the app compiles it rather than
  // duplicating the types.
  transpilePackages: ["@fincrew/schema"],
};

export default config;
