import { focusManager, QueryClient, QueryObserver } from "@tanstack/react-query";
import { afterEach, beforeEach, vi } from "vitest";

import { moderation } from "@/services/moderation";

import { newReportsQuery, pollDelay, QUEUE_POLL_MS } from "./queries";

let client: QueryClient;

beforeEach(() => {
  vi.useFakeTimers();
  client = new QueryClient();
});

afterEach(() => {
  client.clear();
  focusManager.setFocused(undefined);
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function observe(since: string) {
  const observer = new QueryObserver(client, newReportsQuery({ status: "pending" }, since));
  return observer.subscribe(() => {});
}

describe("polling de reportes nuevos", () => {
  test("la espera crece al fallar y nunca pasa de 5 minutos", () => {
    expect(pollDelay(0)).toBe(QUEUE_POLL_MS);
    expect(pollDelay(1)).toBe(60_000);
    expect(pollDelay(2)).toBe(120_000);
    expect(pollDelay(10)).toBe(300_000);
  });

  test("pide cada 30 s con since", async () => {
    const getNewReports = vi.spyOn(moderation, "getNewReports").mockResolvedValue([]);
    const stop = observe("2026-12-02T12:00:00Z");

    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(QUEUE_POLL_MS);
    await vi.advanceTimersByTimeAsync(QUEUE_POLL_MS);

    expect(getNewReports).toHaveBeenCalledTimes(3);
    expect(getNewReports).toHaveBeenLastCalledWith({ status: "pending" }, "2026-12-02T12:00:00Z");
    stop();
  });

  test("si la API falla espera cada vez más, sin romper", async () => {
    const getNewReports = vi.spyOn(moderation, "getNewReports").mockRejectedValue(new Error("500"));
    const stop = observe("2026-12-02T12:01:00Z");

    await vi.advanceTimersByTimeAsync(0);
    expect(getNewReports).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(QUEUE_POLL_MS);
    expect(getNewReports).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(QUEUE_POLL_MS);
    expect(getNewReports).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(2 * QUEUE_POLL_MS);
    expect(getNewReports).toHaveBeenCalledTimes(2);
    stop();
  });

  test("con la pestaña oculta no pide nada y reanuda al volver", async () => {
    const getNewReports = vi.spyOn(moderation, "getNewReports").mockResolvedValue([]);
    const stop = observe("2026-12-02T12:02:00Z");
    await vi.advanceTimersByTimeAsync(0);
    expect(getNewReports).toHaveBeenCalledTimes(1);

    focusManager.setFocused(false);
    await vi.advanceTimersByTimeAsync(2 * 60_000);
    expect(getNewReports).toHaveBeenCalledTimes(1);

    focusManager.setFocused(true);
    await vi.advanceTimersByTimeAsync(QUEUE_POLL_MS);
    expect(getNewReports.mock.calls.length).toBeGreaterThan(1);
    stop();
  });
});
