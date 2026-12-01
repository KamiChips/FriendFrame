export type Role = "admin" | "moderator";

export interface RoleRow {
  user_id: string;
  username: string;
  profile_pic: string | null;
  role: Role;
  granted_by_username: string | null;
  granted_at: string; // ISO
}

export interface AuthUser {
  id: string;
  role: Role;
}