import type { Request, RequestHandler } from 'express';
import { rateLimit, type RateLimitInfo } from 'express-rate-limit';

const WINDOW_MS = 60 * 60 * 1000;

export function reportRateLimit(limit = 10): RequestHandler {
    return rateLimit({
        windowMs: WINDOW_MS,
        limit,
        standardHeaders: 'draft-8',
        legacyHeaders: false,
        keyGenerator: (req) => req.user!.id,
        handler: (req, res) => {
            const resetAt =
                (
                    req as Request & { rateLimit?: RateLimitInfo }
                ).rateLimit?.resetTime?.getTime() ?? Date.now() + WINDOW_MS;
            res.status(429).json({
                error: 'TOO_MANY_REPORTS',
                retry_after: Math.max(
                    1,
                    Math.ceil((resetAt - Date.now()) / 1000)
                ),
            });
        },
    });
}
