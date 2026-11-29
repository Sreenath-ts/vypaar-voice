import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  optimizeDeps: {
    // onnxruntime loads its WASM loader from /ort/ at runtime; pre-bundling breaks that path.
    exclude: ["onnxruntime-web"],
  },
  server: {
    port: 5173,
    proxy: {
      // Browser calls /api/* and /health; Vite forwards them to the Express server.
      "/api": "http://localhost:4000",
      "/health": "http://localhost:4000",
    },
  },
});
