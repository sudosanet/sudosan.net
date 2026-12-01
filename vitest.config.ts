import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/unit/**/*.test.ts"],
    environment: "node",
    // Node 25+ exposes an experimental global localStorage and warns when it has no backing
    // file; the tests never use it.
    execArgv: ["--no-experimental-webstorage"],
  },
});
