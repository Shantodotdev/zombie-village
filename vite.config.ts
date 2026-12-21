import { defineConfig } from "vite";

export default defineConfig({
  // hmr off: several automated play-tests share this server; reload the page by hand
  server: { port: 5173, strictPort: true, hmr: false },
  build: { target: "es2022", chunkSizeWarningLimit: 4000 },
});
