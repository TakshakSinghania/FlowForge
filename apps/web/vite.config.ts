import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const api = process.env.FLOWFORGE_API_PROXY ?? "http://localhost:4000";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { "@": new URL("./src", import.meta.url).pathname } },
  server: {
    port: 5173,
    // same-origin in development: the session cookie is first-party and no CORS preflights are needed
    proxy: {
      "/api": { target: api, changeOrigin: true },
      "/socket.io": { target: api, ws: true, changeOrigin: true },
      "/healthz": { target: api, changeOrigin: true },
    },
  },
  preview: { port: 5173, proxy: { "/api": { target: api, changeOrigin: true }, "/socket.io": { target: api, ws: true, changeOrigin: true } } },
  build: { sourcemap: true, chunkSizeWarningLimit: 900 },
});
