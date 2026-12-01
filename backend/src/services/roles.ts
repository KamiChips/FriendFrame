import type { Role, RoleRow } from "../types/roles.js";
import type { TeamMember } from "../schemas/team-schema.js";

const RANK: Record<Role, number> = { admin: 0, moderator: 1 };

export function listTeam(rows: RoleRow[], currentUserId: string): TeamMember[] {
  const adminCount = rows.filter((r) => r.role === "admin").length;

  return rows
    .map((r) => ({
      // whitelist explícita: aunque el repo devuelva de más, no se serializa
      user_id: r.user_id,
      username: r.username,
      profile_pic: r.profile_pic,
      role: r.role,
      granted_by: r.granted_by_username ?? null,
      granted_at: r.granted_at,
      is_self: r.user_id === currentUserId,
      is_last_admin: r.role === "admin" && adminCount === 1,
    }))
    .sort(
      (a, b) =>
        RANK[a.role] - RANK[b.role] ||
        a.username.localeCompare(b.username, undefined, { sensitivity: "base" }),
    );
}