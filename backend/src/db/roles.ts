import type { RoleRow } from "../types/roles.js";

export interface RolesRepo {
  findAllWithUsers(): Promise<RoleRow[]>;
}

/*
Query de referencia (nombres de tablas/columnas a ajustar):

SELECT r.user_id, u.username, u.profile_pic, r.role,
       g.username AS granted_by_username, r.granted_at
FROM user_roles r
JOIN users u ON u.id = r.user_id
LEFT JOIN users g ON g.id = r.granted_by
*/