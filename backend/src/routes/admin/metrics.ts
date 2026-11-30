// TODO: remplazar cada bloque por su consulta en la base
import { Router, Request, Response } from "express";
import { requireAdmin } from "../../middleware/auth.js"; //placeholder

const router = Router();

async function getMetrics() {
    return {
        generated_at: new Date().toISOString(),
        // reportes con status pending o en review
        open_reports: { pending: 5, in_review: 2, total: 7 },
        // resueltos por semana
        resolved_per_week: [
            { week_start: "2026-10-05", count: 4 },
            { week_start: "2026-10-12", count: 7 },
            { week_start: "2026-10-19", count: 3 },
            { week_start: "2026-10-26", count: 9 },
            { week_start: "2026-11-02", count: 6 },
            { week_start: "2026-11-09", count: 5 },
            { week_start: "2026-11-16", count: 8 },
            { week_start: "2026-11-23", count: 3 },
        ],
        // conteo de repoertes (por motivo)
        reports_by_reason: [
            { reason: "spam", count: 12 },
            { reason: "harrasment", count: 8 },
            { reason: "inappropriate_content", count: 6 },
            { reason: "fake_profile", count: 4 },
            { reason: "other", count: 2 },
        ],
        // usuarios suspendidos y baneados
        users: { suspended: 4, banned: 2 },
        // promedo de resolver at - created at en horas
        avg_resolution_time_hours: 18.5,
    };
}

router.get("/admin/metrics", requireAdmin, async (_req: Request, res: Response) => {
    try {
        res.json(await getMetrics());
    } catch (err) {
        console.error("metrics error", err);
        res.status(500).json({ error: "internal_error" });
    }
});

export default router;