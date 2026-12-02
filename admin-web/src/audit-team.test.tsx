import { screen, waitFor, within } from "@testing-library/react";
import { afterEach, vi } from "vitest";

import { ApiError } from "@/services/api/client";
import { type AuditPage, moderation } from "@/services/moderation";
import { renderApp, signInAsModerator } from "@/test/render-app";
import type { AuditEntry } from "@/types/moderation";

afterEach(() => {
  vi.restoreAllMocks();
});

const entry = (id: string, moderator: string): AuditEntry => ({
  id,
  date: "8 Nov · 11:02",
  year: "2026",
  moderator,
  action: "took_case",
  target: `Post by @autor_${id}`,
  report: null,
  notes: "",
});

const page = (entries: AuditEntry[], nextCursor: string | null = null): AuditPage => ({
  entries,
  total: entries.length,
  dateRangeLabel: "1 Nov 2026 – 8 Nov 2026",
  nextCursor,
});

describe("bitácora", () => {
  test("filtrar por moderador muestra solo sus acciones", async () => {
    vi.spyOn(moderation, "getAuditLog").mockImplementation(async (query) =>
      page(
        [entry("1", "@admin"), entry("2", "@moderator2")].filter(
          (candidate) => !query.moderator || candidate.moderator === query.moderator,
        ),
      ),
    );
    renderApp("/audit?moderator=@moderator2");

    const table = await screen.findByRole("table", undefined, { timeout: 3000 });
    expect(within(table).getByText("Post by @autor_2")).toBeInTheDocument();
    expect(within(table).queryByText("Post by @autor_1")).not.toBeInTheDocument();
  });

  test("el rango de fechas filtra la consulta", async () => {
    const getAuditLog = vi.spyOn(moderation, "getAuditLog").mockResolvedValue(page([entry("1", "@admin")]));
    const { user, location } = renderApp("/audit");

    const from = await screen.findByLabelText("From", undefined, { timeout: 3000 });
    await user.type(from, "2026-11-01");
    await waitFor(() => expect(location().search).toContain("from=2026-11-01"));
    await waitFor(() =>
      expect(getAuditLog).toHaveBeenLastCalledWith(expect.objectContaining({ from: "2026-11-01" }), null),
    );
  });

  test("Cargar más trae la siguiente página", async () => {
    const getAuditLog = vi
      .spyOn(moderation, "getAuditLog")
      .mockImplementation(async (_query, cursor) =>
        cursor === "c-2"
          ? page([entry("3", "@admin")])
          : page([entry("1", "@admin"), entry("2", "@admin")], "c-2"),
      );
    const { user } = renderApp("/audit");

    await user.click(await screen.findByRole("button", { name: "Load more" }, { timeout: 3000 }));
    expect(await screen.findByText("Post by @autor_3")).toBeInTheDocument();
    expect(getAuditLog).toHaveBeenCalledWith(expect.anything(), "c-2");
  });

  test("un moderador que entra a /audit a mano ve Sin permiso", async () => {
    await signInAsModerator();
    renderApp("/audit");
    expect(
      await screen.findByText("You don't have permission to view this section", undefined, { timeout: 3000 }),
    ).toBeInTheDocument();
  });
});

describe("equipo", () => {
  test("al último admin no se le puede quitar el rol", async () => {
    vi.spyOn(moderation, "getTeam").mockResolvedValue({
      lastUpdated: "",
      members: [
        {
          id: "a",
          name: "Admin",
          handle: "@admin",
          initials: "A",
          role: "admin",
          grantedBy: null,
          joinedAt: "1 Nov 2026",
          isCurrentUser: true,
          isLastAdmin: true,
        },
        {
          id: "b",
          name: "Otra",
          handle: "@otra_admin",
          initials: "O",
          role: "admin",
          grantedBy: "@admin",
          joinedAt: "2 Nov 2026",
          isLastAdmin: true,
        },
      ],
    });
    renderApp("/team");

    expect(
      await screen.findByRole("button", { name: "Remove role from @otra_admin" }, { timeout: 3000 }),
    ).toBeDisabled();
    expect(screen.getByText("The only admin can't be removed")).toBeInTheDocument();
  });

  test("si el backend rechaza quitar el rol, se explica por qué", async () => {
    vi.spyOn(moderation, "removeRole").mockRejectedValue(new ApiError(400, "LAST_ADMIN"));
    const { user } = renderApp("/team");

    await user.click(
      await screen.findByRole("button", { name: "Remove role from @moderator2" }, { timeout: 3000 }),
    );
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: /Remove/ }));
    expect(await screen.findByText("The team needs at least one admin")).toBeInTheDocument();
  });
});
