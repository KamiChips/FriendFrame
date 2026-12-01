import { Router, type Request, type RequestHandler } from "express";
import type { RolesRepo } from "../db/roles.js";
import type { AuthUser, Role } from "../types/roles.js";
import { listTeam } from "../services/roles.js";

interface Deps {
  rolesRepo: RolesRepo;
  requireRole: (role: Role) => RequestHandler;
}

export function createAdminRolesRouter({ rolesRepo, requireRole }: Deps): Router {
  const router = Router();

  router.get("/roles", requireRole("admin"), async (req, res, next) => {
    try {
      const user = (req as Request & { user?: AuthUser }).user!;
      const rows = await rolesRepo.findAllWithUsers();
      res.status(200).json(listTeam(rows, user.id));
    } catch (err) {
      next(err);
    }
  });

  return router;
}