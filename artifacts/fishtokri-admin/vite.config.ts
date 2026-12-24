import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import path from "path";

const port = Number(process.env.PORT) || 3000;
const basePath = process.env.BASE_PATH || "/";
const atWassupLiveChatUrl = (() => {
  const value = process.env.AIRAVATA_API_BASE_URL;
  if (!value) return "";
  try {
    const base = new URL(value);
    if (base.protocol !== "https:" || base.username || base.password || base.search || base.hash) return "";
    return new URL("/live-chat", base.origin).toString();
  } catch {
    return "";
  }
})();

export default defineConfig({
  base: basePath,
  // The provider page URL is public; credentials remain server-side.
  define: {
    "import.meta.env.VITE_ATWASSUP_LIVE_CHAT_URL": JSON.stringify(atWassupLiveChatUrl),
  },
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "src"),
    },
    dedupe: ["react", "react-dom"],
  },
  root: path.resolve(import.meta.dirname),
  build: {
    outDir: path.resolve(import.meta.dirname, "dist/public"),
    emptyOutDir: true,
  },
  server: {
    port,
    host: "0.0.0.0",
    allowedHosts: true,
    proxy: {
      "/api": {
        target: "http://localhost:8080",
        changeOrigin: true,
        secure: false,
      },
      "/images": {
        target: "http://localhost:8080",
        changeOrigin: true,
        secure: false,
      },
    },
  },
  preview: {
    port,
    host: "0.0.0.0",
    allowedHosts: true,
  },
});
