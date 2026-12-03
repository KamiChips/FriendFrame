import { screen, waitFor, within } from "@testing-library/react";
import { afterEach, vi } from "vitest";

import { formatDate } from "@/lib/format";
import type { AdminMetrics } from "@/services/admin/admin";
import { moderation, type ReportPage } from "@/services/moderation";
import { renderApp } from "@/test/render-app";
import type { Report } from "@/types/moderation";

const weeks = (counts: number[]) =>
  counts.map((count, i) => ({ week_start: `2026-10-${String(5 + i * 7).padStart(2, "0")}`, count }));

const metrics = (overrides: Partial<AdminMetrics> = {}): AdminMetrics => ({
  generated_at: "2026-12-02T12:00:00Z",
  open_reports: { pending: 9, in_review: 3, total: 12 },
  resolved_per_week: weeks([1, 2, 3, 4, 5, 6, 7, 8]),
  reports_by_reason: [
    { reason: "spam", count: 3 },
    { reason: "false account", count: 1 },
  ],
  users: { suspended: 5, banned: 2 },
  avg_resolution_time_hours: 18.5,
  ...overrides,
});

function serveMetrics(body: AdminMetrics) {
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async () =>
        new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } }),
    ),
  );
}

const report = (id: string): Report => ({
  id,
  timeAgo: "5 min ago",
  contentType: "post",
  reason: "Spam",
  user: { handle: `@author_${id}`, initials: "A", avatarUrl: null },
  reportCount: 1,
  status: "in_review",
  assignee: "@admin",
});

const page = (reports: Report[], total = reports.length): ReportPage => ({
  reports,
  total,
  openCount: total,
  dateLabel: "",
  nextCursor: null,
  newestAt: null,
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const card = (label: string) => screen.getByText(label).closest("[data-slot='card']") as HTMLElement;

describe("dashboard", () => {
  test("muestra las métricas: 5 suspendidos y 2 baneados en tarjetas separadas", async () => {
    serveMetrics(metrics());
    renderApp("/dashboard");

    expect(await screen.findByText("Suspended users", undefined, { timeout: 10000 })).toBeInTheDocument();
    expect(within(card("Open reports")).getByText("12")).toBeInTheDocument();
    expect(within(card("Suspended users")).getByText("5")).toBeInTheDocument();
    expect(within(card("Banned users")).getByText("2")).toBeInTheDocument();
    expect(within(card("Avg. resolution time")).getByText("18.5 h")).toBeInTheDocument();
    expect(screen.getByText("Resolved reports · last 8 weeks")).toBeInTheDocument();
    expect(screen.getByText("False account")).toBeInTheDocument();
  }, 15000);

  test("con métricas en cero muestra estados vacíos sin errores", async () => {
    serveMetrics(
      metrics({
        open_reports: { pending: 0, in_review: 0, total: 0 },
        resolved_per_week: weeks([0, 0, 0, 0, 0, 0, 0, 0]),
        reports_by_reason: [],
        users: { suspended: 0, banned: 0 },
        avg_resolution_time_hours: null,
      }),
    );
    vi.spyOn(moderation, "getReports").mockResolvedValue(page([]));
    renderApp("/dashboard");

    expect(await screen.findByText("No reports yet.", undefined, { timeout: 3000 })).toBeInTheDocument();
    expect(within(card("Avg. resolution time")).getByText("—")).toBeInTheDocument();
    expect(screen.getByText("You have no cases in review. Take one from the queue.")).toBeInTheDocument();
    expect(screen.queryByText(/Something went wrong/)).not.toBeInTheDocument();
  });

  test("saluda a quien inició sesión con la fecha de hoy", async () => {
    serveMetrics(metrics());
    vi.spyOn(moderation, "getCurrentUser").mockResolvedValue({
      handle: "@ana",
      name: "Ana López",
      initials: "AL",
      role: "admin",
    });
    renderApp("/dashboard");

    expect(
      await screen.findByText(
        `Hi, Ana López. Here's the pulse of the community today, ${formatDate(new Date())}.`,
        undefined,
        { timeout: 3000 },
      ),
    ).toBeInTheDocument();
  });

  test("'Mis casos en revisión (N)' muestra el total y abre la cola filtrada", async () => {
    serveMetrics(metrics());
    const getReports = vi
      .spyOn(moderation, "getReports")
      .mockResolvedValue(page([report("a"), report("b"), report("c"), report("d"), report("e")], 7));
    const { user, location } = renderApp("/dashboard");

    expect(
      await screen.findByRole("heading", { name: "My cases in review (7)" }, { timeout: 3000 }),
    ).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: /Open case/ })).toHaveLength(4);
    expect(getReports).toHaveBeenCalledWith({ status: "in_review", assignedToMe: true });

    await user.click(screen.getByRole("link", { name: "View my cases →" }));
    await waitFor(() => expect(location().pathname).toBe("/reports"));
    expect(location().search).toBe("?status=in_review&mine=1");
  });
});
