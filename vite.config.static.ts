import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Standalone static build for deployment on a standard host (e.g. Tencent
// Cloud CVM) without the Cloudflare / vinext runtime. The app is a pure
// client-side demo (mock data), so it compiles to static HTML + assets.
export default defineConfig({
  plugins: [react()],
  build: {
    outDir: "dist-cvm",
    emptyOutDir: true,
  },
});
