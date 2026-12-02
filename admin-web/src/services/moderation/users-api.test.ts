import { vi } from "vitest";

import { ApiError, type ApiClient } from "../api/client";
import { type ApiHiddenItem, type ApiUserProfile, createUsersApi, toUserProfile } from "./users-api";

const USER = "6d6d6d6d-0000-4000-8000-00000000006d";
const REPORT = "a1b2c3d4-0000-4000-8000-000000000001";

const profile: ApiUserProfile = {
  id: USER,
  username: "carlos_dev",
  full_name: "Carlos Pérez",
  avatar_url: null,
  created_at: "2026-10-01T12:00:00Z",
  account_status: "suspended",
  suspended_until: "2026-11-15T12:00:00Z",
  active_sanction: null,
  counts: {
    reports_received: 6,
    reports_received_targets: 3,
    reports_made: 4,
    reports_made_dismissed: 3,
    sanctions: 3,
  },
  timeline: [
    {
      id: "e3",
      action: "suspend",
      created_at: "2026-11-08T12:00:00Z",
      moderator: { id: "m", username: "mod_ana" },
      report_id: REPORT,
      notes: "Acoso",
      suspend_until: "2026-11-15T12:00:00Z",
    },
    {
      id: "e2",
      action: "warn",
      created_at: "2026-11-07T12:00:00Z",
      moderator: { id: "m", username: "mod_ana" },
      report_id: null,
      notes: null,
      suspend_until: null,
    },
    {
      id: "e1",
      action: "restore",
      created_at: "2026-11-06T12:00:00Z",
      moderator: { id: "a", username: null },
      report_id: null,
      notes: "Error",
      suspend_until: null,
    },
  ],
};

const hiddenItem: ApiHiddenItem = {
  type: "comment",
  id: "c-1",
  hidden_at: "2026-11-08T12:00:00Z",
  excerpt: "texto oculto",
  media_url: null,
  account_owner: null,
  hidden_by: { id: "m", username: "mod_ana" },
  report_id: null,
};

describe("adaptador de usuarios", () => {
  test("el perfil trae la línea de tiempo en orden y la sanción activa", () => {
    const result = toUserProfile({ ...profile, active_sanction: profile.timeline[0]! }, [hiddenItem]);

    expect(result.timeline.map(({ kind, title }) => ({ kind, title }))).toEqual([
      { kind: "suspension", title: "7-day suspension" },
      { kind: "warning", title: "Warning" },
      { kind: "restoration", title: "Restored" },
    ]);
    expect(result.timeline[0]).toMatchObject({
      moderator: "@mod_ana",
      reportCode: "FF-A1B2C3D4",
      note: "Acoso",
    });
    expect(result.timeline[2]?.moderator).toBe("a former moderator");
    expect(result.activeSanction).toMatchObject({ until: "15 Nov", appliedBy: "@mod_ana", reportId: REPORT });
    expect(result.counters.map((counter) => counter.caption)).toEqual([
      "3 different items",
      "3 dismissed",
      "Warnings, suspensions and bans",
    ]);
    expect(result.hiddenContent[0]).toMatchObject({
      contentType: "comment",
      profileOwnerHandle: null,
      hiddenBy: "@mod_ana",
      excerpt: "texto oculto",
      reportId: undefined,
    });
  });

  test("la búsqueda no manda textos de menos de 2 caracteres", async () => {
    const api = vi.fn(async () => ({ users: [], has_more: false, total_accounts: 0 }));
    const users = createUsersApi(api as unknown as ApiClient);

    await users.getUsers({ query: "a", status: "banned" });
    expect(api).toHaveBeenLastCalledWith("/admin/users?status=banned");
    await users.getUsers({ query: " car " });
    expect(api).toHaveBeenLastCalledWith("/admin/users?q=car");
  });

  test("encuentra el id por handle solo con coincidencia exacta", async () => {
    const api = vi.fn(async () => ({
      users: [
        { id: "1", username: "carlos_dev2" },
        { id: "2", username: "Carlos_Dev" },
      ],
      has_more: false,
      total_accounts: 2,
    }));
    const users = createUsersApi(api as unknown as ApiClient);

    await expect(users.findUserIdByHandle("@carlos_dev")).resolves.toBe("2");
    await expect(users.findUserIdByHandle("@unknown")).resolves.toBeNull();
    expect(api).toHaveBeenCalledTimes(1);
  });

  test("restaurar contenido usa el tipo que trajo el perfil y omite notas vacías", async () => {
    const api = vi.fn(async (path: string) => {
      if (path.endsWith("/hidden-content?limit=50")) return { items: [hiddenItem] };
      if (path === `/admin/users/${USER}`) return profile;
      return {};
    }) as unknown as ApiClient & ReturnType<typeof vi.fn>;
    const users = createUsersApi(api);

    await users.getUser(USER);
    await users.restoreContent(USER, "c-1", "  ");
    expect(api).toHaveBeenLastCalledWith("/admin/content/comment/c-1/restore", { method: "POST", body: {} });

    await expect(users.restoreContent(USER, "c-1")).rejects.toThrow("UNKNOWN_HIDDEN_CONTENT");
  });

  test("restaurar cuenta manda las notas y un usuario inexistente es null", async () => {
    const api = vi.fn(async (path: string) => {
      if (path.includes("missing")) throw new ApiError(404, "NOT_FOUND");
      return {};
    }) as unknown as ApiClient & ReturnType<typeof vi.fn>;
    const users = createUsersApi(api);

    await users.restoreAccount(USER, " Fue un error ");
    expect(api).toHaveBeenLastCalledWith(`/admin/users/${USER}/restore`, {
      method: "POST",
      body: { notes: "Fue un error" },
    });
    await expect(users.getUser("missing")).resolves.toBeNull();
  });

  test("un mensaje oculto se muestra como mensaje de chat y se restaura como message", async () => {
    const message: ApiHiddenItem = { ...hiddenItem, type: "message", id: "m-1" };
    const api = vi.fn(async (path: string) => {
      if (path.endsWith("/hidden-content?limit=50")) return { items: [message] };
      if (path === `/admin/users/${USER}`) return profile;
      return {};
    }) as unknown as ApiClient & ReturnType<typeof vi.fn>;
    const users = createUsersApi(api);

    const result = await users.getUser(USER);
    expect(result?.hiddenContent[0]?.contentType).toBe("chat_message");
    await users.restoreContent(USER, "m-1");
    expect(api).toHaveBeenLastCalledWith("/admin/content/message/m-1/restore", { method: "POST", body: {} });
  });
});
