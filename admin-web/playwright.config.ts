import { defineConfig, devices } from "@playwright/test";

// pruebas de punta a punta en un navegador real contra el build de produccion (vite preview)
export default defineConfig({
  testDir: "e2e",
  testIgnore: "full/**",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: "http://localhost:4173",
    trace: "on-first-retry",
    viewport: { width: 1440, height: 900 },
  },
  projects: [
    {
      name: "chromium",
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 1440, height: 900 },
        // PW_CHANNEL=msedge usa el Edge instalado en lugar de descargar Chromium
        channel: process.env.PW_CHANNEL,
      },
    },
  ],
  webServer: {
    command: "npm run build && npm run preview -- --port 4173 --strictPort",
    url: "http://localhost:4173",
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
