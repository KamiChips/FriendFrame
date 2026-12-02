import type { SupabaseClient } from "@supabase/supabase-js";

import type { CurrentUser, TeamRole } from "@/types/moderation";

import { ApiError, type ApiClient } from "../api/client";
import { AuthError, type ModerationService } from "./types";

export interface AdminMe {
  id: string;
  username: string;
  full_name: string;
  avatar_url: string | null;
  role: TeamRole;
}

type SessionAuth = Pick<SupabaseClient["auth"], "signInWithPassword" | "signOut">;

export type SessionService = Pick<ModerationService, "signIn" | "signOut" | "getCurrentUser">;

export function initialsOf(name: string) {
  const letters = name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => word[0] ?? "")
    .join("");
  return letters.toUpperCase() || "?";
}

export function toCurrentUser(me: AdminMe): CurrentUser {
  return {
    handle: `@${me.username}`,
    name: me.full_name || undefined,
    initials: initialsOf(me.full_name || me.username),
    role: me.role,
    avatarUrl: me.avatar_url,
  };
}

export function createSessionService(auth: SessionAuth, api: ApiClient): SessionService {
  const signOut = async () => {
    await auth.signOut({ scope: "local" });
  };

  return {
    async signIn({ email, password }) {
      const { error } = await auth.signInWithPassword({ email, password });
      if (error) throw new AuthError("invalid_credentials");

      try {
        await api<AdminMe>("/admin/me", { notifySessionEnd: false });
      } catch (failure) {
        await signOut();
        if (failure instanceof ApiError && failure.status === 403) throw new AuthError("not_authorized");
        throw failure;
      }
    },
    signOut,
    async getCurrentUser() {
      return toCurrentUser(await api<AdminMe>("/admin/me"));
    },
  };
}
