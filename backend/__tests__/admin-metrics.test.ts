import request from "supertest";
import { createApp } from "../src/app.js";
import { describe, it, expect } from 'vitest';

// La primera parte del token de prueba es el id del usuario; solo "mod" tiene rol
const app = createApp({
    verifyToken: async (token) => ({ id: token.split(".")[0] ?? "" }),
    getStaffRole: async (userId) => (userId === "mod" ? "moderator" : null),
    getAccountStatus: async () => ({ status: "active", suspendedUntil: null }),
});
const tokenFor = (userId: string) => ({ Authorization: `Bearer ${userId}.e30.firma` });
const staff = tokenFor("mod");

describe(" GET /admin/metrics (placeholder)", () => {
    it("responde 200 con la estructura esperada", async() => {
        const res = await request(app).get("/admin/metrics").set(staff);
        expect(res.status).toBe(200);

        expect(res.body.open_reports).toEqual(
            expect.objectContaining({
                pending: expect.any(Number),
                in_review: expect.any(Number),
                total: expect.any(Number),
            })
        );

        expect(res.body.resolved_per_week).toHaveLength(8);
        for (const w of res.body.resolved_per_week) {
            expect(w).toEqual({
                week_start: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
                count: expect.any(Number),
            });
        }

        expect(Array.isArray(res.body.reports_by_reason)).toBe(true);
        expect(res.body.users).toEqual({
            suspended: expect.any(Number),
            banned: expect.any(Number),
        });
        expect(typeof res.body.avg_resolution_time_hours).toBe("number");
    });

    it("open_reports.total es pending + in_review", async () => {
        const res = await request(app).get("/admin/metrics").set(staff);
        const { pending, in_review, total } = res.body.open_reports;
        expect(total).toBe(pending + in_review);
    });

    it("no exponde datos personales ni IDs", async () => {
        const res = await request(app).get("/admin/metrics").set(staff);
        expect(JSON.stringify(res.body)).not.toMatch(/user_id|email|reporter|"id"/);
    });

    it("sin token → 401", async () => {
        const res = await request(app).get("/admin/metrics");
        expect(res.status).toBe(401);
    });

    it("usuario sin rol → 403", async () => {
        const res = await request(app).get("/admin/metrics").set(tokenFor("normal"));
        expect(res.status).toBe(403);
    });

    // Pendiente hasta tener la base conectada
    it.todo("con 5 pending y 3 resolved → la respuesta coincide con la base");
})