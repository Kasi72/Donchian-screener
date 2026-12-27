import { defineConfig } from "vitest/config";
import path from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      "@": rootDir,
    },
  },
  test: {
    include: ["tests/**/*.test.{ts,tsx}"],
    // Keep the release gate stable on memory-constrained Windows hosts.
    fileParallelism: false,
    maxWorkers: 1,
  },
});
