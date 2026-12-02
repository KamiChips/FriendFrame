import { renderHook } from "@testing-library/react";
import { afterEach, beforeEach, vi } from "vitest";

import { IDLE_TIMEOUT_MS, useIdleTimeout } from "./use-idle-timeout";

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("cierre por inactividad", () => {
  test("30 minutos sin actividad → cierra sesión", () => {
    const onIdle = vi.fn();
    renderHook(() => useIdleTimeout(onIdle));

    vi.advanceTimersByTime(IDLE_TIMEOUT_MS - 1);
    expect(onIdle).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onIdle).toHaveBeenCalledTimes(1);
  });

  test("cualquier actividad reinicia el conteo", () => {
    const onIdle = vi.fn();
    renderHook(() => useIdleTimeout(onIdle));

    vi.advanceTimersByTime(IDLE_TIMEOUT_MS - 1000);
    window.dispatchEvent(new KeyboardEvent("keydown"));
    vi.advanceTimersByTime(IDLE_TIMEOUT_MS - 1000);
    expect(onIdle).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1000);
    expect(onIdle).toHaveBeenCalledTimes(1);
  });

  test("al salir del panel deja de contar", () => {
    const onIdle = vi.fn();
    const { unmount } = renderHook(() => useIdleTimeout(onIdle));
    unmount();
    vi.advanceTimersByTime(IDLE_TIMEOUT_MS * 2);
    expect(onIdle).not.toHaveBeenCalled();
  });
});
