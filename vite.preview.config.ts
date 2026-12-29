// The local preview of src/me only. The plugin build is vite.config.ts.
import { defineConfig } from "vite";

export default defineConfig({
  publicDir: false,
  oxc: { jsx: { runtime: "classic" } },
  build: { outDir: "dist-preview", emptyOutDir: true, rolldownOptions: { input: "preview.html" } },
});
