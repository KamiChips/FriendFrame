import request from "supertest";
import { createApp } from "../src/app.js";
import { describe, it, expect } from 'vitest';
import { count } from "node:console";

const app = createApp();

describe(" GET /admin/metrics (placeholder)", () => {
    it("responde 200 con la estructura esperada", async() => {
        const res = await request(app).get("/admin/metrics"); //agregar .set(adminAuth) con F3-13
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
        const res = await request(app).get("/admin/metrics");
        const { pending, in_review, total } = res.body.open_reports;
        expect(total).toBe(pending + in_review);
    });

    it("no exponde datos personales ni IDs", async () => {
        const res = await request(app).get("/admin/metrics");
        expect(JSON.stringify(res.body)).not.toMatch(/user_id|email|reporter|"id"/);
    });

    // Pendientes hasta tener F3-13 y la base conectada
    it.todo("sin token → 401");
    it.todo("usuario no admin → 403");
    it.todo("con 5 pending y 3 resolved → la respuesta coincide con la base");
})