import { vi } from "vitest";

import { ApiError, type ApiClient } from "../api/client";
import { type AdminMe, createSessionService, initialsOf, toCurrentUser } from "./session";
import { AuthError } from "./types";

const moderator: AdminMe = {
  id: "a1",
  username: "mod_ana",
  full_name: "Ana María López",
  avatar_url: null,
  role: "moderator",
};

function setup({ signInError = null, me }: { signInError?: Error | null; me: () => Promise<AdminMe> }) {
  const auth = {
    signInWithPassword: vi.fn(async () => ({ error: signInError, data: {} })),
    signOut: vi.fn(async () => ({ error: null })),
  };
  const api = vi.fn(me) as unknown as ApiClient & ReturnType<typeof vi.fn>;
  const service = createSessionService(auth as never, api);
  return { auth, api, service };
}

const credentials = { email: "ana@friendframe.app", password: "secreta-123" };

describe("sesión del panel", () => {
  test("un moderador inicia sesión y se valida con /admin/me", async () => {
    const { service, api, auth } = setup({ me: async () => moderator });
    await expect(service.signIn(credentials)).resolves.toBeUndefined();
    expect(api).toHaveBeenCalledWith("/admin/me", { notifySessionEnd: false });
    expect(auth.signOut).not.toHaveBeenCalled();
  });

  test("un usuario sin rol no pasa: cierra la sesión y responde not_authorized", async () => {
    const { service, auth } = setup({
      me: async () => {
        throw new ApiError(403, "FORBIDDEN");
      },
    });
    await expect(service.signIn(credentials)).rejects.toEqual(new AuthError("not_authorized"));
    expect(auth.signOut).toHaveBeenCalledWith({ scope: "local" });
  });

  test("contraseña incorrecta → invalid_credentials sin consultar la API", async () => {
    const { service, api } = setup({
      signInError: new Error("Invalid login credentials"),
      me: async () => moderator,
    });
    await expect(service.signIn(credentials)).rejects.toEqual(new AuthError("invalid_credentials"));
    expect(api).not.toHaveBeenCalled();
  });

  test("cerrar sesión solo cierra la del panel", async () => {
    const { service, auth } = setup({ me: async () => moderator });
    await service.signOut();
    expect(auth.signOut).toHaveBeenCalledWith({ scope: "local" });
  });

  test("getCurrentUser arma el usuario que usa el panel", async () => {
    const { service } = setup({ me: async () => moderator });
    await expect(service.getCurrentUser()).resolves.toEqual({
      handle: "@mod_ana",
      name: "Ana María López",
      initials: "AM",
      role: "moderator",
      avatarUrl: null,
    });
  });

  test("iniciales con nombre vacío usan el usuario", () => {
    expect(initialsOf("  ")).toBe("?");
    expect(toCurrentUser({ ...moderator, full_name: "" }).initials).toBe("M");
  });
});
