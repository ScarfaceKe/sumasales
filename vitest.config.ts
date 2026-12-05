import { defineConfig } from "vitest/config";
import path from "path";

export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  // tsconfig.app.json excludes src/**/__tests__/**, so test .tsx files get no
  // jsx setting from tsconfig discovery — force the automatic runtime here or
  // JSX compiles to React.createElement and crashes with "React is not defined".
  esbuild: {
    jsx: "automatic",
  },
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./src/__tests__/setup.ts"],
    include: ["src/__tests__/**/*.test.{ts,tsx}"],
  },
});
