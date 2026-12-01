import type { TeamMemberDto } from "@/schemas/team";
import type { TeamMember } from "@/types/moderation";

// "ana" → "A", "moderator1" → "M". El backend no manda iniciales.
const initialsOf = (username: string) => username.slice(0, 1).toUpperCase();

export const toTeamMember = (r: TeamMemberDto): TeamMember => ({
  id: r.user_id,
  name: r.username, // el backend no manda nombre visible, solo username
  handle: r.username,
  initials: initialsOf(r.username),
  avatarUrl: r.profile_pic,
  role: r.role,
  grantedBy: r.granted_by,
  joinedAt: r.granted_at,
  isCurrentUser: r.is_self,
  isSelf: r.is_self,
  isLastAdmin: r.is_last_admin,
});

export const canRemoveRole = (m: TeamMember) =>
  !m.isSelf && !m.isCurrentUser && !m.isLastAdmin;