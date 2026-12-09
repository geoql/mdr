import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    projects: ["packages/*"],
    coverage: {
      provider: "v8",
      include: ["packages/*/src/**/*.ts", "packages/*/opencode/**/*.ts", "packages/*/bin/**/*.ts"],
      // OpenTUI `.tsx` views are layout only and are verified live in the TUI;
      // every label, value and tone they draw comes from tested `.ts` modules.
      exclude: ["packages/*/dist/**", "**/*.d.ts", "**/*.tsx"],
      reporter: ["text", "lcov", "json-summary"],
      reportsDirectory: "./coverage",
      thresholds: {
        statements: 100,
        branches: 100,
        functions: 100,
        lines: 100,
      },
    },
  },
});
