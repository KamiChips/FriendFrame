import type { TeamRole } from "@/types/moderation";

const RANK: Record<TeamRole, number> = { moderator: 1, admin: 2 };

export const hasRole = (role: TeamRole, minimum: TeamRole) => RANK[role] >= RANK[minimum];
