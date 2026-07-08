import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  // Relative base so the built asset URLs work when served from a
  // GitHub Pages project subpath (e.g. https://<user>.github.io/note/).
  base: "./",
  plugins: [react()],
});
