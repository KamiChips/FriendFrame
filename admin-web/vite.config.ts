/// <reference types="vitest/config" />
import { readFileSync } from "node:fs";
import path from "node:path";

import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv, type Plugin } from "vite";

import { contentSecurityPolicy } from "./src/lib/csp.ts";

function staticWebAppConfig(mode: string): Plugin {
  return {
    name: "static-web-app-config",
    apply: "build",
    generateBundle() {
      const env = loadEnv(mode, import.meta.dirname, "VITE_");
      const config = JSON.parse(
        readFileSync(path.resolve(import.meta.dirname, "staticwebapp.config.json"), "utf8"),
      );
      config.globalHeaders["Content-Security-Policy"] = contentSecurityPolicy({
        apiUrl: env.VITE_API_URL,
        supabaseUrl: env.VITE_SUPABASE_URL,
        blobUrl: env.VITE_BLOB_URL,
      });
      this.emitFile({
        type: "asset",
        fileName: "staticwebapp.config.json",
        source: `${JSON.stringify(config, null, 2)}\n`,
      });
    },
  };
}

export default defineConfig(({ mode }) => ({
  plugins: [react(), tailwindcss(), staticWebAppConfig(mode)],
  resolve: {
    alias: { "@": path.resolve(import.meta.dirname, "src") },
  },
  build: {
    // librerias pesadas y estables en su propio archivo: se cachean entre despliegues
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes("node_modules/recharts") || id.includes("node_modules/d3-")) return "charts";
          if (id.includes("node_modules/react-router")) return "router";
          if (id.includes("node_modules/@tanstack")) return "query";
        },
      },
    },
  },
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./src/test/setup.ts"],
    include: ["src/**/*.test.{ts,tsx}"],
    css: false,
    coverage: {
      include: ["src/**/*.{ts,tsx}"],
      exclude: ["src/components/ui/**", "src/test/**", "src/main.tsx", "**/*.d.ts"],
    },
  },
}));
