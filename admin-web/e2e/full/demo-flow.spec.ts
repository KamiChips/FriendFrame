import { randomUUID } from "node:crypto";

import { type APIRequestContext, expect, test } from "@playwright/test";
import pg from "pg";

import { API_URL, DATABASE_URL, E2E_PASSWORD, emailFor, signAccessToken } from "./env.ts";

let pool: pg.Pool;

test.beforeEach(() => {
  pool = new pg.Pool({ connectionString: DATABASE_URL, max: 2 });
});

test.afterEach(async () => {
  await pool.end();
});

const handle = (id: string) => `e2e_${id.slice(0, 8)}`;

const authHeaders = (userId: string) => ({
  Authorization: `Bearer ${signAccessToken(userId, emailFor(userId))}`,
});

async function asUser(pool: pg.Pool, userId: string, sql: string, params: unknown[]) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT set_config('request.jwt.claims', $1, true)", [
      JSON.stringify({ sub: userId }),
    ]);
    await client.query("SET LOCAL ROLE authenticated");
    const result = await client.query(sql, params);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

async function accountStatus(request: APIRequestContext, userId: string) {
  const res = await request.get(`${API_URL}/me/status`, { headers: authHeaders(userId) });
  return { status: res.status(), body: await res.json() };
}

async function seed(pool: pg.Pool) {
  const ids = { userA: randomUUID(), userB: randomUUID(), moderator: randomUUID(), post: randomUUID() };
  const description = `Publicación ofensiva ${ids.post.slice(0, 8)}`;
  for (const [id, name] of [
    [ids.userA, "Usuaria A"],
    [ids.userB, "Usuario B"],
    [ids.moderator, "Moderadora E2E"],
  ]) {
    await pool.query(
      `INSERT INTO public.users (user_id, full_name, username, email, email_confirmed_at)
       VALUES ($1, $2, $3, $4, now())`,
      [id, name, handle(id), emailFor(id)],
    );
  }
  await pool.query("INSERT INTO public.user_roles (user_id, role) VALUES ($1, 'moderator')", [ids.moderator]);
  await pool.query(
    `INSERT INTO public.posts (post_id, author_id, account_owner_id, media, description)
     VALUES ($1, $2, $2, 'posts/e2e.png', $3)`,
    [ids.post, ids.userB, description],
  );
  return { ...ids, description };
}

test("A reporta, B borra, el moderador revisa la evidencia y suspende a B", async ({ page, request }) => {
  const { userA, userB, moderator, post, description } = await seed(pool);

  const created = await request.post(`${API_URL}/reports`, {
    headers: authHeaders(userA),
    data: { target_id: post, target_type: "post", reason: "hate speech", details: "Me insultó en su post" },
  });
  expect(created.status()).toBe(201);
  const { report_id: reportId } = await created.json();

  const deleted = await asUser(pool, userB, "DELETE FROM public.posts WHERE post_id = $1", [post]);
  expect(deleted.rowCount).toBe(1);

  expect(await accountStatus(request, userB)).toEqual({ status: 200, body: { status: "active" } });

  await page.goto("/");
  await page.getByLabel("Email").fill(emailFor(moderator));
  await page.getByLabel("Password", { exact: true }).fill(E2E_PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { name: "Dashboard", level: 1 })).toBeVisible();

  await page
    .getByRole("navigation", { name: "Sections" })
    .getByRole("link", { name: /Reports/ })
    .click();
  const row = page.getByRole("table", { name: "Report queue" }).locator(`a[href="/reports/${reportId}"]`);
  await expect(row).toBeVisible();
  await row.click();
  await expect(page).toHaveURL(new RegExp(`/reports/${reportId}$`));

  await expect(page.getByText("Deleted by author")).toBeVisible();
  await expect(page.getByTestId("evidence-text")).toHaveText(description);

  await page.getByRole("button", { name: "Take case" }).click();
  await page.getByRole("radio", { name: "Suspend author" }).click();
  await page.getByRole("button", { name: "3 days" }).click();
  await page.getByRole("button", { name: "Apply suspension" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Suspend", exact: true }).click();
  await expect(page.getByText("User suspended")).toBeVisible();

  const suspended = await accountStatus(request, userB);
  expect(suspended.status).toBe(403);
  expect(suspended.body.error).toBe("ACCOUNT_SUSPENDED");
  expect(Date.parse(suspended.body.until)).toBeGreaterThan(Date.now() + 2 * 24 * 60 * 60 * 1000);

  const { rows } = await pool.query<{ action: string; target_id: string }>(
    `SELECT action::text, target_id FROM public.moderation_actions
     WHERE moderator_id = $1 ORDER BY created_at`,
    [moderator],
  );
  expect(rows.map((row) => row.action)).toEqual(
    expect.arrayContaining(["claim", "view_evidence", "suspend"]),
  );
  expect(rows.find((row) => row.action === "suspend")?.target_id).toBe(userB);
});
