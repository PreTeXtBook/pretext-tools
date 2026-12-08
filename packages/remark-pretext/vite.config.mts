/// <reference types='vitest' />
import { defineConfig } from "vite";
import dts from "vite-plugin-dts";
import * as path from "path";

export default defineConfig(() => ({
  root: import.meta.dirname,
  cacheDir: "../../node_modules/.vite/packages/remark-pretext",
  plugins: [
    dts({
      entryRoot: "src",
      tsconfigPath: path.join(import.meta.dirname, "tsconfig.lib.json"),
      pathsToAliases: false,
    }),
  ],
  build: {
    outDir: "dist",
    emptyOutDir: true,
    reportCompressedSize: true,
    commonjsOptions: {
      transformMixedEsModules: true,
    },
    lib: {
      entry: "src/index.ts",
      name: "remark-pretext",
      fileName: (format) => (format === "es" ? "index.js" : "index.cjs"),
      formats: ["es", "cjs"],
    },
    rollupOptions: {
      external: [
        "@pretextbook/ptxast",
        "remark-directive",
        "remark-parse",
        "unified",
        "unist-util-visit",
        "mdast-util-definition-list",
        "micromark-extension-definition-list",
        "mdast-util-directive",
        "mdast-util-gfm-table",
        "micromark-extension-gfm-table",
        "@types/mdast",
      ],
    },
  },
  test: {
    name: "remark-pretext",
    watch: false,
    globals: true,
    environment: "node",
    include: ["{src,tests}/**/*.{test,spec}.{js,mjs,cjs,ts,mts,cts,jsx,tsx}"],
    reporters: ["default"],
    coverage: {
      reportsDirectory: "../../coverage/packages/remark-pretext",
      provider: "v8" as const,
    },
  },
}));
