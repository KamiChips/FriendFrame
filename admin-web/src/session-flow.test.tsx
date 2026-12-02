import { screen, waitFor } from "@testing-library/react";
import { afterEach, vi } from "vitest";

import { ApiError } from "@/services/api/client";
import { moderation } from "@/services/moderation";
import { renderApp } from "@/test/render-app";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("sesión vencida o ausente", () => {
  test("sin sesión, una ruta del panel lleva al login sin aviso", async () => {
    vi.spyOn(moderation, "getCurrentUser").mockRejectedValue(new ApiError(401, "NO_SESSION"));
    const { location } = renderApp("/reports");

    expect(await screen.findByRole("button", { name: "Sign in" })).toBeInTheDocument();
    expect(location().pathname).toBe("/");
    expect(screen.queryByText(/session expired|inactivity/)).not.toBeInTheDocument();
  });

  test("con el token vencido al abrir el panel → login con aviso", async () => {
    vi.spyOn(moderation, "getCurrentUser").mockRejectedValue(new ApiError(401, "UNAUTHORIZED"));
    const { location } = renderApp("/reports");

    expect(
      await screen.findByText("Your session expired. Please sign in again.", undefined, { timeout: 3000 }),
    ).toBeInTheDocument();
    expect(location().search).toBe("?session=expired");
  });

  test("si el token vence durante el uso → regresa al login con aviso", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ error: "UNAUTHORIZED" }), { status: 401 })),
    );
    const signOut = vi.spyOn(moderation, "signOut");
    const { location } = renderApp("/dashboard");

    expect(
      await screen.findByText("Your session expired. Please sign in again.", undefined, { timeout: 3000 }),
    ).toBeInTheDocument();
    await waitFor(() => expect(location().pathname).toBe("/"));
    expect(signOut).toHaveBeenCalled();
  });

  test("el login explica el cierre por inactividad", async () => {
    renderApp("/?session=idle");
    expect(
      await screen.findByText("You were signed out after 30 minutes of inactivity.", undefined, {
        timeout: 3000,
      }),
    ).toBeInTheDocument();
  });

  test("un aviso desconocido en la URL no se muestra", async () => {
    renderApp("/?session=<script>");
    expect(
      await screen.findByText("A safe space starts with you.", undefined, { timeout: 3000 }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/session expired|inactivity/)).not.toBeInTheDocument();
  });
});
