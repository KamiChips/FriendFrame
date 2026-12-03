import { vi } from "vitest";

import type { ApiClient } from "../api/client";
import {
  type ApiQueuePage,
  type ApiQueueReport,
  createReportsApi,
  timeAgo,
  toQueueSearch,
  toReport,
} from "./reports-api";

const NOW = Date.parse("2026-12-02T12:00:00Z");

const apiReport: ApiQueueReport = {
  report_id: "r-1",
  target_type: "message",
  target_id: "m-1",
  reason: "false account",
  status: "dismissed",
  created_at: "2026-12-02T11:45:00Z",
  reporter: { username: "ana" },
  target_owner: { id: "u-1", username: "carlos_dev", full_name: "Carlos Pérez", avatar_url: "c.jpg" },
  target_report_count: 3,
  assigned_to: { id: "m-1", username: "mod_ana" },
};

describe("adaptador de la cola", () => {
  test("los filtros del panel se traducen a la API", () => {
    expect(
      toQueueSearch(
        { status: "resolved", contentType: "chat_message", reason: "Hate speech", assignedToMe: true },
        "cursor-1",
      ).toString(),
    ).toBe(
      "status=resolved%2Cdismissed&target_type=message&reason=hate+speech&assigned_to=me&cursor=cursor-1",
    );
    expect(toQueueSearch({}).toString()).toBe("");
  });

  test("cada reporte se adapta al modelo del panel", () => {
    expect(toReport(apiReport, NOW)).toEqual({
      id: "r-1",
      timeAgo: "15 min ago",
      contentType: "chat_message",
      reason: "False account",
      user: { handle: "@carlos_dev", initials: "CP", avatarUrl: "c.jpg" },
      reportCount: 3,
      status: "resolved",
      assignee: "@mod_ana",
    });
  });

  test("contenido borrado y sin asignar", () => {
    const report = toReport({ ...apiReport, target_owner: null, assigned_to: null, status: "pending" }, NOW);
    expect(report.user).toEqual({ handle: "@unknown", initials: "?", avatarUrl: null });
    expect(report.assignee).toBeNull();
    expect(report.status).toBe("pending");
  });

  test("hace cuánto llegó", () => {
    expect(timeAgo("2026-12-02T11:59:30Z", NOW)).toBe("Just now");
    expect(timeAgo("2026-12-02T09:00:00Z", NOW)).toBe("3 h ago");
    expect(timeAgo("2026-11-30T12:00:00Z", NOW)).toBe("2 d ago");
    expect(timeAgo("2026-11-01T12:00:00Z", NOW)).toBe("1 Nov 2026");
  });

  test("getReports pide la página y devuelve el cursor siguiente", async () => {
    const page: ApiQueuePage = { reports: [apiReport], next_cursor: "c-2", total: 40, open_count: 12 };
    const api = vi.fn(async () => page) as unknown as ApiClient & ReturnType<typeof vi.fn>;

    const result = await createReportsApi(api).getReports({ status: "pending" }, "c-1");

    expect(api).toHaveBeenCalledWith("/admin/reports?status=pending&cursor=c-1");
    expect(result).toMatchObject({ total: 40, openCount: 12, nextCursor: "c-2" });
    expect(result.reports).toHaveLength(1);
  });

  test("el contador del menú sale de open_count", async () => {
    const api = vi.fn(async () => ({ reports: [], next_cursor: null, total: 0, open_count: 7 }));
    await expect(createReportsApi(api as unknown as ApiClient).getSectionCounts()).resolves.toEqual({
      reports: 7,
    });
  });

  test("getNewReports pide solo lo posterior a since", async () => {
    const api = vi.fn(async () => ({ reports: [apiReport], next_cursor: null, total: 1, open_count: 1 }));
    const reportsApi = createReportsApi(api as unknown as ApiClient);

    await expect(
      reportsApi.getNewReports({ status: "pending" }, "2026-12-02T11:00:00.000Z"),
    ).resolves.toEqual(["r-1"]);
    expect(api).toHaveBeenCalledWith(
      "/admin/reports?status=pending&since=2026-12-02T11%3A00%3A00.000Z&limit=100",
    );

    await expect(reportsApi.getNewReports({}, null)).resolves.toEqual([]);
    expect(api).toHaveBeenCalledTimes(1);
  });
});
