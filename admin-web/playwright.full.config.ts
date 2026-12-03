import { defineConfig, devices } from "@playwright/test";

import {
  API_PORT,
  API_URL,
  AUTH_URL,
  BLOB_CONNECTION_STRING,
  DATABASE_URL,
  JWT_SECRET,
  PANEL_PORT,
} from "./e2e/full/env.ts";

export default defineConfig({
  testDir: "e2e/full",
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: `http://localhost:${PANEL_PORT}`,
    trace: "retain-on-failure",
    viewport: { width: 1440, height: 900 },
  },
  projects: [
    {
      name: "chromium",
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 1440, height: 900 },
        channel: process.env.PW_CHANNEL,
      },
    },
  ],
  webServer: [
    {
      command: "node e2e/full/auth-server.ts",
      url: `${AUTH_URL}/health`,
      reuseExistingServer: !process.env.CI,
      env: { E2E_JWT_SECRET: JWT_SECRET },
    },
    {
      command: "npm run build && npm start",
      cwd: "../backend",
      url: `${API_URL}/health`,
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
      env: {
        NODE_ENV: "production",
        PORT: String(API_PORT),
        DATABASE_URL,
        BLOB_CONNECTION_STRING,
        JWT_SECRET,
        SUPABASE_URL: AUTH_URL,
        SUPABASE_JWT_SECRET: JWT_SECRET,
        CORS_ORIGINS: `http://localhost:${PANEL_PORT}`,
        KEY_VAULT_URL: "",
      },
    },
    {
      command: `npm run build && npm run preview -- --port ${PANEL_PORT} --strictPort`,
      url: `http://localhost:${PANEL_PORT}`,
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
      env: {
        VITE_API_URL: API_URL,
        VITE_SUPABASE_URL: AUTH_URL,
        VITE_SUPABASE_ANON_KEY: "e2e-anon-key",
        VITE_BLOB_URL: "http://127.0.0.1:10000",
      },
    },
  ],
});
