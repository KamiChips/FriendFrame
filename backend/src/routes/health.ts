import { Router } from "express";

type CheckResult = "ok" | "error";

// remplazar por select (F0-08)
async function checkDb(): Promise<CheckResult> {
    // para probar el 503
    return process.env.HEALTH_FAKE_DB === "error" ? "error" : "ok";

}

// remplazar por containerClient (F0-08)
async function checkBlob(): Promise<CheckResult> {
    // para probar el 503
    return process.env.HEALTH_FAKE_BLOB === "error" ? "error" : "ok";
}

export function healthRouter() {
    const router = Router();

    router.get("/health", async (_req, res) => {
        const [db, blob] = await Promise.all([checkDb(), checkBlob()]);
        const healthy = db === "ok" && blob === "ok";

        res.status(healthy ? 200: 503).set("Cache_Control", "no-store").json({ status: healthy ? "ok" : "error", db,blob });
    });

    return router;
}