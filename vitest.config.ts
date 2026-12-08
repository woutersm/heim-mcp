import { defineConfig } from "vitest/config";

export default defineConfig({
  // examples/ imports the package by name, as a user's module does.
  resolve: { alias: { "heim-mcp": new URL("./src/index.ts", import.meta.url).pathname } },
  test: {
    environment: "node",
    include: ["test/**/*.test.ts"],
  },
});
