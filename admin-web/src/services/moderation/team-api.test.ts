import { afterEach, vi } from "vitest";

import { type ApiClient, createApiClient } from "../api/client";
import { type ApiAuditEntry, createTeamApi, rangeLabel, toAuditEntry, toTeamMember } from "./team-api";

const entry = (overrides: Partial<ApiAuditEntry>): ApiAuditEntry => ({
  id: "a-1",
  action: "suspend",
  created_at: "2026-11-08T11:02:00",
  moderator: { id: "m", username: "mod_ana" },
  target: { type: "profile", id: "u", username: "carlos_dev" },
  report_id: "abcdef12-0000-4000-8000-000000000000",
  notes: "Acoso repetido",
  role: null,
  suspend_until: "2026-11-15T11:02:00",
  ...overrides,
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("adaptador de bitácora y equipo", () => {
  test("cada acción se traduce a la del panel con su objetivo y notas", () => {
    expect(toAuditEntry(entry({}))).toEqual({
      id: "a-1",
      date: "8 Nov · 11:02",
      year: "2026",
      moderator: "@mod_ana",
      action: "suspended_account",
      target: "@carlos_dev",
      report: { id: "abcdef12-0000-4000-8000-000000000000", code: "FF-ABCDEF12" },
      notes: "7 days · Acoso repetido",
    });

    const hidden = toAuditEntry(
      entry({
        action: "hide_content",
        target: { type: "post", id: "p", username: "carlos_dev" },
        notes: null,
      }),
    );
    expect(hidden).toMatchObject({ action: "hid_content", target: "Post by @carlos_dev", notes: "" });

    const granted = toAuditEntry(
      entry({ action: "grant_role", role: "moderator", report_id: null, notes: null }),
    );
    expect(granted).toMatchObject({ action: "granted_role", notes: "Moderator", report: null });
  });

  test("el rango de fechas", () => {
    expect(rangeLabel({ from: null, to: null })).toBe("No actions yet");
    expect(rangeLabel({ from: "2026-11-01T12:00:00", to: "2026-11-08T12:00:00" })).toBe(
      "1 Nov 2026 – 8 Nov 2026",
    );
  });

  test("filtrar por moderador usa su id; un moderador fuera del equipo no trae nada", async () => {
    const api = vi.fn(async (path: string) => {
      if (path === "/admin/roles") return { members: [{ user_id: "id-ana", username: "mod_ana" }] };
      return { entries: [], next_cursor: null, total: 0, range: { from: null, to: null } };
    }) as unknown as ApiClient & ReturnType<typeof vi.fn>;
    const team = createTeamApi(api);

    await team.getAuditLog({ moderator: "@mod_ana", action: "took_case" }, "c-1");
    expect(api).toHaveBeenLastCalledWith("/admin/audit?moderator_id=id-ana&action=claim&cursor=c-1");

    const calls = api.mock.calls.length;
    await expect(team.getAuditLog({ moderator: "@ex_mod" })).resolves.toMatchObject({
      entries: [],
      total: 0,
    });
    expect(api.mock.calls.length).toBe(calls + 1);
  });

  test("el rango de fechas incluye el día final completo", async () => {
    const api = vi.fn(async (_path: string) => ({
      entries: [],
      next_cursor: null,
      total: 0,
      range: { from: null, to: null },
    }));
    await createTeamApi(api as unknown as ApiClient).getAuditLog({ from: "2026-11-01", to: "2026-11-08" });

    const params = new URLSearchParams(String(api.mock.calls[0]?.[0]).split("?")[1]);
    expect(params.get("from")).toBe(new Date("2026-11-01T00:00:00").toISOString());
    expect(params.get("to")).toBe(new Date("2026-11-09T00:00:00").toISOString());
  });

  test("el equipo marca a quien eres tú y al último admin", () => {
    expect(
      toTeamMember({
        user_id: "u",
        username: "ana",
        full_name: "Ana López",
        avatar_url: null,
        role: "admin",
        granted_by: null,
        granted_at: "2026-11-01T12:00:00Z",
        is_self: true,
        is_last_admin: true,
      }),
    ).toMatchObject({
      handle: "@ana",
      name: "Ana López",
      grantedBy: null,
      isCurrentUser: true,
      isLastAdmin: true,
    });
  });

  test("quitar un rol funciona con la respuesta 204 sin cuerpo", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(null, { status: 204 })),
    );
    const api = createApiClient({ baseUrl: "https://api.test", getToken: async () => "t" });
    await expect(createTeamApi(api).removeRole("u-1")).resolves.toBeUndefined();
  });
});
