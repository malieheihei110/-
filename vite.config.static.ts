import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Legacy static fallback retained only for the old read-only site.
// It has no API, authentication or database and must not be deployed as the
// production quotation system. Production uses the Next.js build.
export default defineConfig({
  plugins: [react()],
  build: {
    outDir: "dist-cvm",
    emptyOutDir: true,
  },
});
