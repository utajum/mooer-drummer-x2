import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // happy-dom provides document/localStorage for modules that touch the DOM
    // (ui/log guards on getElementById returning null, so tests stay quiet)
    environment: "happy-dom",
    include: ["src/**/*.test.ts"],
  },
});
