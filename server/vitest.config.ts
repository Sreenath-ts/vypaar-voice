import { defineConfig } from "vitest/config";

// The test files share one database and the embedding model loads on first use, so run them one at a
// time and allow for slow database calls.
export default defineConfig({
  test: {
    fileParallelism: false,
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
