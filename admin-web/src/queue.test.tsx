import { screen, waitFor, within } from "@testing-library/react";
import { afterEach, vi } from "vitest";

import { moderation, type ReportPage } from "@/services/moderation";
import { renderApp } from "@/test/render-app";
import type { Report } from "@/types/moderation";

afterEach(() => {
  vi.restoreAllMocks();
});

const report = (id: string, overrides: Partial<Report> = {}): Report => ({
  id,
  timeAgo: "5 min ago",
  contentType: "post",
  reason: "Spam",
  user: { handle: `@user_${id}`, initials: "U", avatarUrl: null },
  reportCount: 1,
  status: "pending",
  assignee: null,
  ...overrides,
});

const page = (reports: Report[], nextCursor: string | null = null): ReportPage => ({
  reports,
  total: 3,
  openCount: 3,
  dateLabel: "2 Dec 2026",
  nextCursor,
  newestAt: "2026-12-02T12:00:00Z",
});

describe("cola de reportes conectada", () => {
  test("cambiar los filtros cambia la consulta", async () => {
    const getReports = vi.spyOn(moderation, "getReports");
    const { user } = renderApp("/reports");
    await screen.findByText("Showing", { exact: false });

    await user.click(screen.getByRole("switch", { name: "Assigned to me" }));
    await waitFor(() =>
      expect(getReports).toHaveBeenLastCalledWith(
        expect.objectContaining({ status: "pending", assignedToMe: true }),
        null,
      ),
    );
  });

  test("el texto de los usuarios se muestra como texto, nunca como HTML", async () => {
    const payload = "<script>alert(1)</script>";
    vi.spyOn(moderation, "getReports").mockResolvedValue(
      page([report("x", { user: { handle: payload, initials: "?", avatarUrl: null } })]),
    );
    renderApp("/reports");

    expect((await screen.findAllByText(payload)).length).toBeGreaterThan(0);
    expect(document.querySelector("script")).toBeNull();
  });

  test("si la API falla muestra el error y Reintentar vuelve a pedir", async () => {
    const getReports = vi.spyOn(moderation, "getReports").mockRejectedValue(new Error("500"));
    const { user } = renderApp("/reports");

    const retry = await screen.findByRole("button", { name: "Retry" });
    expect(screen.getByText("We couldn't load the reports")).toBeInTheDocument();

    const calls = getReports.mock.calls.length;
    getReports.mockResolvedValue(page([report("a")]));
    await user.click(retry);
    expect(await screen.findByText("@user_a")).toBeInTheDocument();
    expect(getReports.mock.calls.length).toBeGreaterThan(calls);
  });

  test("Cargar más pide la siguiente página con el cursor y la agrega", async () => {
    const getReports = vi
      .spyOn(moderation, "getReports")
      .mockImplementation(async (_query, cursor) =>
        cursor === "c-2" ? page([report("c")]) : page([report("a"), report("b")], "c-2"),
      );
    const { user } = renderApp("/reports");

    await screen.findByText("@user_a");
    await user.click(screen.getByRole("button", { name: "Load more" }));

    const table = await screen.findByRole("table");
    expect(await within(table).findByText("@user_c")).toBeInTheDocument();
    expect(within(table).getByText("@user_a")).toBeInTheDocument();
    expect(getReports).toHaveBeenCalledWith(expect.anything(), "c-2");
    expect(screen.queryByRole("button", { name: "Load more" })).not.toBeInTheDocument();
  });

  test("los reportes nuevos se avisan y al hacer clic aparecen arriba", async () => {
    const reports = vi.spyOn(moderation, "getReports").mockResolvedValue(page([report("viejo")]));
    const getNewReports = vi.spyOn(moderation, "getNewReports").mockResolvedValue(["nuevo"]);
    const { user } = renderApp("/reports");

    const banner = await screen.findByRole("button", { name: /1 new report — click to view/ });
    expect(getNewReports).toHaveBeenCalledWith(
      expect.objectContaining({ status: "pending" }),
      "2026-12-02T12:00:00Z",
    );

    reports.mockResolvedValue(page([report("nuevo"), report("viejo")]));
    getNewReports.mockResolvedValue([]);
    await user.click(banner);

    expect(await screen.findByText("1 new report added · Queue updated")).toBeInTheDocument();
    const rows = within(await screen.findByRole("table")).getAllByRole("row");
    expect(rows[1]).toHaveTextContent("@user_nuevo");
  });
});
