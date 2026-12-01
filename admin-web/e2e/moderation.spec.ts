import { expect, type Page, test } from "@playwright/test";

// repuesta fija de GET /admin/metrics para que el test
const metricsMock = {
  generated_at: "2026-11-30T12:00:00.000Z",
  open_reports: { pending: 5, in_review: 2, total: 7 },
  resolved_per_week: [
    { week_start: "2026-10-12", count: 7 },
    { week_start: "2026-10-19", count: 3 },
    { week_start: "2026-10-26", count: 9 },
    { week_start: "2026-11-02", count: 6 },
    { week_start: "2026-11-09", count: 5 },
    { week_start: "2026-11-16", count: 8 },
    { week_start: "2026-11-23", count: 3 },
    { week_start: "2026-11-30", count: 4 },
  ],
  reports_by_reason: [
    { reason: "spam", count: 12 },
    { reason: "harassment", count: 8 },
    { reason: "other", count: 2 },
  ],
  users: { suspended: 4, banned: 2 },
  avg_resolution_time_hours: 18.5,
};

// debe registrarse antes de abrir la pagina, o la primera peticion sale sin simular
async function mockAdminMetrics(page: Page) {
  await page.route("**/admin/metrics", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: { "access-control-allow-origin": "*" },
      body: JSON.stringify(metricsMock),
    }),
  );
}

// cuentas del modo simulado: cualquier contrasena de 6+ caracteres con correo @friendframe.test
async function signIn(page: Page, email = "admin@friendframe.test") {
  await mockAdminMetrics(page);
  await page.goto("/");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill("clave-de-prueba");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { name: "Dashboard", level: 1 })).toBeVisible();
}

test("un admin resuelve un reporte de punta a punta", async ({ page }) => {
  await signIn(page);
  await page
    .getByRole("navigation", { name: "Sections" })
    .getByRole("link", { name: /Reports/ })
    .click();

  await page.getByRole("combobox", { name: "Type" }).click();
  await page.getByRole("option", { name: "Post" }).click();
  await expect(page).toHaveURL(/type=post/);
  // la tabla conserva los resultados anteriores mientras llega la nueva consulta:
  // se espera al pie del filtro aplicado antes de elegir una fila
  await expect(page.getByText(/^Showing 2 of 2 reports/)).toBeVisible();

  await page
    .getByTestId("row-r1")
    .getByRole("link", { name: /Open report from @carlos_dev/ })
    .click();
  await expect(page).toHaveURL(/\/reports\/r1$/);
  await page.getByRole("button", { name: "Take case" }).click();
  await page.getByRole("radio", { name: "Warn author" }).click();
  await page.getByRole("button", { name: "Send warning" }).click();

  await expect(page).toHaveURL(/\/reports\?notice=/);
  await expect(page.getByText("Queue updated · 3 reports resolved")).toBeVisible();
  await expect(page.getByText("Warning sent")).toBeVisible();
});

test("las rutas profundas funcionan al recargar y el tema se recuerda", async ({ page }) => {
  await page.goto("/users/u1?tab=hidden");
  await expect(page.getByRole("heading", { name: "@carlos_dev", level: 1 })).toBeVisible();
  await expect(page.getByRole("tab", { name: /Hidden content/ })).toHaveAttribute("data-state", "active");

  const dark = await page.evaluate(() => document.documentElement.classList.contains("dark"));
  await page.getByRole("button", { name: /Change theme/ }).click();
  await page.reload();
  await expect(page.locator("html")).toHaveClass(dark ? /^(?!.*dark)/ : /dark/);
});

test("un moderador no puede abrir la bitacora", async ({ page }) => {
  await signIn(page, "moderator@friendframe.test");
  await expect(page.getByRole("link", { name: "Audit log" })).toHaveCount(0);
});
