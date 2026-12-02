import { afterEach, vi } from "vitest";

import { ApiError, createApiClient, isNoSession, onUnauthorized } from "./client";

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("cliente de la API", () => {
  test("manda el token como Bearer", async () => {
    const fetchMock = vi.fn(async () => json(200, { ok: true }));
    vi.stubGlobal("fetch", fetchMock);
    const api = createApiClient({ baseUrl: "https://api.test/", getToken: async () => "token-1" });

    await expect(api("/admin/me")).resolves.toEqual({ ok: true });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.test/admin/me");
    expect(init.headers).toMatchObject({ Authorization: "Bearer token-1" });
  });

  test("sin sesión no llama al backend", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const api = createApiClient({ baseUrl: "https://api.test", getToken: async () => null });

    const error = await api("/admin/me").catch((e: unknown) => e);
    expect(isNoSession(error)).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test("un 401 avisa a la app; con notifyUnauthorized: false no", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => json(401, { error: "UNAUTHORIZED" })),
    );
    const handler = vi.fn();
    const stop = onUnauthorized(handler);
    const api = createApiClient({ baseUrl: "https://api.test", getToken: async () => "vencido" });

    await expect(api("/admin/metrics")).rejects.toEqual(new ApiError(401, "UNAUTHORIZED"));
    expect(handler).toHaveBeenCalledTimes(1);

    await expect(api("/admin/me", { notifyUnauthorized: false })).rejects.toBeInstanceOf(ApiError);
    expect(handler).toHaveBeenCalledTimes(1);
    stop();
  });

  test("conserva el código de error del backend", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => json(403, { error: "ACCOUNT_BANNED" })),
    );
    const api = createApiClient({ baseUrl: "https://api.test", getToken: async () => "t" });
    await expect(api("/admin/me")).rejects.toEqual(new ApiError(403, "ACCOUNT_BANNED"));
  });
});
