// temporal remplazar con f3-13
import { Request, Response, NextFunction } from "express";

type AdminRequest = Request & { user?: { id: string; role: string } };

export function requireAdmin(req: Request, res: Response, next: NextFunction) {
    // Solo permite el bypas fuera de production
    if (process.env.NODE_ENV === "production") {
        return res.status(503).json({ error: "auth_not_implemented" });
    }

    // Simula admin
    (req as AdminRequest).user = { id: "placeholder-admin", role:"admin"};
    next();
}