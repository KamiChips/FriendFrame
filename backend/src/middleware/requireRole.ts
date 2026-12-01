import type { Request, RequestHandler } from "express";
import type { AuthUser, Role } from "../types/roles.js";

export const requireRole =
  (role: Role): RequestHandler =>
  (req, res, next) => {
    const user = (req as Request & { user?: AuthUser }).user;
    if (!user) return void res.status(401).json({ error: "unauthenticated" });
    if (user.role !== role) return void res.status(403).json({ error: "forbidden" });
    next();
  };