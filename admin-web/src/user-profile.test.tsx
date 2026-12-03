import { screen, waitFor, within } from "@testing-library/react";
import { afterEach, vi } from "vitest";

import { moderation } from "@/services/moderation";
import { renderApp } from "@/test/render-app";
import type { HiddenContent, ReportDetail, UserProfile } from "@/types/moderation";

afterEach(() => {
  vi.restoreAllMocks();
});

const USER = "6d6d6d6d-0000-4000-8000-00000000006d";

const hiddenPost: HiddenContent = {
  id: "p-1",
  contentType: "post",
  reportId: undefined,
  reportCode: undefined,
  profileOwnerHandle: "@ana.rmz",
  hiddenAt: "8 Nov 2026",
  hiddenBy: "@mod_ana",
  excerpt: "<b>no es html</b>",
  mediaUrl: "https://blob.test/m.jpg?sp=r",
};

function profile(overrides: Partial<UserProfile> = {}): UserProfile {
  return {
    id: USER,
    handle: "@carlos_dev",
    initials: "CP",
    avatarUrl: null,
    name: "Carlos Pérez",
    memberSince: "1 Oct 2026",
    status: "suspended",
    activeSanction: { until: "15 Nov", appliedBy: "@admin", appliedAt: "8 Nov 2026" },
    counters: [],
    timeline: [
      {
        id: "e3",
        kind: "suspension",
        title: "7-day suspension",
        date: "8 Nov 2026 · 12:00",
        moderator: "@admin",
      },
      { id: "e2", kind: "warning", title: "Warning", date: "7 Nov 2026 · 12:00", moderator: "@admin" },
      { id: "e1", kind: "ban", title: "Account banned", date: "6 Nov 2026 · 12:00", moderator: "@admin" },
    ],
    hiddenContent: [hiddenPost],
    ...overrides,
  };
}

describe("vista de usuario", () => {
  test("un usuario con 3 sanciones muestra 3 entradas en orden", async () => {
    vi.spyOn(moderation, "getUser").mockResolvedValue(profile());
    renderApp(`/users/${USER}`);

    const first = await screen.findByText("7-day suspension");
    const titles = within(first.closest("ol, ul")!).getAllByText(/suspension|Warning|banned/);
    expect(titles.map((node) => node.textContent)).toEqual(["7-day suspension", "Warning", "Account banned"]);
  });

  test("restaurar la cuenta cambia el estado a activo", async () => {
    let restored = false;
    vi.spyOn(moderation, "getUser").mockImplementation(async () =>
      restored ? profile({ status: "active", activeSanction: null }) : profile(),
    );
    const restore = vi.spyOn(moderation, "restoreAccount").mockImplementation(async () => {
      restored = true;
    });
    const { user } = renderApp(`/users/${USER}`);

    await user.click(await screen.findByRole("button", { name: "Restore account" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText(/Internal notes/), "Fue un error");
    await user.click(within(dialog).getByRole("button", { name: "Restore" }));

    expect(await screen.findByRole("button", { name: "Account active" })).toBeInTheDocument();
    expect(restore).toHaveBeenCalledWith(USER, "Fue un error");
  });
});

describe("contenido oculto", () => {
  test("restaurar un post pide confirmación y lo quita de la lista", async () => {
    let restored = false;
    vi.spyOn(moderation, "getUser").mockImplementation(async () =>
      profile({ hiddenContent: restored ? [] : [hiddenPost] }),
    );
    const restore = vi.spyOn(moderation, "restoreContent").mockImplementation(async () => {
      restored = true;
    });
    const { user } = renderApp(`/users/${USER}?tab=hidden`);

    await user.click(await screen.findByRole("button", { name: "Restore Post" }));
    const dialog = await screen.findByRole("dialog", { name: "Restore this post" });
    await user.type(within(dialog).getByLabelText(/Internal notes/), "Revisado");
    await user.click(within(dialog).getByRole("button", { name: "Restore" }));

    expect(await screen.findByText("This account has no hidden content.")).toBeInTheDocument();
    expect(restore).toHaveBeenCalledWith(USER, "p-1", "Revisado");
  });

  test("cancelar no restaura nada", async () => {
    vi.spyOn(moderation, "getUser").mockResolvedValue(profile());
    const restore = vi.spyOn(moderation, "restoreContent");
    const { user } = renderApp(`/users/${USER}?tab=hidden`);

    await user.click(await screen.findByRole("button", { name: "Restore Post" }));
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(restore).not.toHaveBeenCalled();
  });

  test("sin contenido oculto muestra el estado vacío", async () => {
    vi.spyOn(moderation, "getUser").mockResolvedValue(profile({ hiddenContent: [] }));
    renderApp(`/users/${USER}?tab=hidden`);
    expect(await screen.findByText("This account has no hidden content.")).toBeInTheDocument();
  });

  test("la miniatura aparece velada y el extracto como texto plano", async () => {
    vi.spyOn(moderation, "getUser").mockResolvedValue(profile());
    const { user } = renderApp(`/users/${USER}?tab=hidden`);

    const image = await screen.findByAltText("Hidden post");
    expect(image).toHaveStyle({ filter: "blur(10px)" });
    await user.click(screen.getByRole("button", { name: "Click to reveal" }));
    expect(image).not.toHaveStyle({ filter: "blur(10px)" });

    expect(screen.getByText("<b>no es html</b>")).toBeInTheDocument();
    expect(screen.getByText("Hidden · by @mod_ana · 8 Nov 2026")).toBeInTheDocument();
  });
});

describe("enlaces desde el reporte", () => {
  test("el autor y quien reportó enlazan a su perfil", async () => {
    const detail: ReportDetail = {
      id: "r-1",
      code: "FF-1",
      reason: "Spam",
      contentType: "comment",
      reportedAt: "2 Dec 2026 · 10:00",
      status: "pending",
      assignee: null,
      reporterHandle: "@maria.lopez",
      statement: "spam",
      authorHistory: [],
      relatedReports: [],
      content: {
        author: { handle: "@carlos_dev", initials: "C", avatarUrl: null },
        profileOwnerHandle: null,
        isVisible: true,
        postedAt: "1 Dec 2026",
        text: "hola",
        mediaUrl: null,
        isSensitive: false,
        isRevealed: false,
      },
    };
    vi.spyOn(moderation, "getReport").mockResolvedValue(detail);
    vi.spyOn(moderation, "findUserIdByHandle").mockImplementation(async (handle) =>
      handle === "@maria.lopez" ? "id-maria" : handle === "@carlos_dev" ? "id-carlos" : null,
    );
    renderApp("/reports/r-1");

    expect(await screen.findByRole("link", { name: "@maria.lopez" })).toHaveAttribute(
      "href",
      "/users/id-maria",
    );
    expect(await screen.findByRole("link", { name: /View profile/ })).toHaveAttribute(
      "href",
      "/users/id-carlos",
    );
  });
});
