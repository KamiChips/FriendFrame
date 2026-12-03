import { screen, waitFor } from "@testing-library/react";
import { afterEach, vi } from "vitest";

import { ApiError } from "@/services/api/client";
import { moderation } from "@/services/moderation";
import { renderApp, signInAsModerator } from "@/test/render-app";

const forbidden = "You don't have permission to view this section";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("rutas protegidas", () => {
  test("sin sesión, escribir /reports a mano lleva al login", async () => {
    vi.spyOn(moderation, "getCurrentUser").mockRejectedValue(new ApiError(401, "NO_SESSION"));
    const { location } = renderApp("/reports");

    expect(await screen.findByRole("button", { name: "Sign in" })).toBeInTheDocument();
    expect(location().pathname).toBe("/");
  });

  test("un moderador en /audit o /team ve Sin permiso y no se piden los datos", async () => {
    await signInAsModerator();
    const audit = vi.spyOn(moderation, "getAuditLog");
    const team = vi.spyOn(moderation, "getTeam");

    renderApp("/audit");
    expect(await screen.findByText(forbidden)).toBeInTheDocument();

    renderApp("/team");
    expect((await screen.findAllByText(forbidden)).length).toBeGreaterThan(0);
    expect(audit).not.toHaveBeenCalled();
    expect(team).not.toHaveBeenCalled();
  });

  test("un admin sí entra a la bitácora", async () => {
    renderApp("/audit");
    expect(await screen.findByRole("heading", { name: "Audit log" })).toBeInTheDocument();
    expect(screen.queryByText(forbidden)).not.toBeInTheDocument();
  });

  test("un 403 de la API muestra Sin permiso", async () => {
    vi.spyOn(moderation, "getReports").mockRejectedValue(new ApiError(403, "FORBIDDEN"));
    renderApp("/reports");
    expect(await screen.findByText(forbidden)).toBeInTheDocument();
  });
});

describe("cuenta sancionada durante la sesión", () => {
  test("si banean la cuenta mientras se usa → login con el motivo", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ error: "ACCOUNT_BANNED" }), { status: 403 })),
    );
    const signOut = vi.spyOn(moderation, "signOut");
    const { location } = renderApp("/dashboard");

    expect(
      await screen.findByText("Your account was banned, so you were signed out.", undefined, {
        timeout: 3000,
      }),
    ).toBeInTheDocument();
    await waitFor(() => expect(location().search).toBe("?session=banned"));
    expect(signOut).toHaveBeenCalled();
  });

  test("si la cuenta ya está suspendida al abrir el panel → login con el motivo", async () => {
    vi.spyOn(moderation, "getCurrentUser").mockRejectedValue(new ApiError(403, "ACCOUNT_SUSPENDED"));
    renderApp("/reports");
    expect(
      await screen.findByText("Your account is suspended, so you were signed out.", undefined, {
        timeout: 3000,
      }),
    ).toBeInTheDocument();
  });
});
