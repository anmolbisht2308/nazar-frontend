import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  build: { chunkSizeWarningLimit: 800 },
  // Local dev: run nazar-server on :3700 (npm run dev there) and Vite proxies /api to it.
  server: { port: 5173, proxy: { "/api": `http://localhost:${process.env.API_PORT ?? 3700}` } },
});
