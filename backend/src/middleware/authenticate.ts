import type { RequestHandler } from 'express';
import {
    createRemoteJWKSet,
    errors,
    jwtVerify,
    type JWTPayload,
    type JWTVerifyOptions,
} from 'jose';
import { z } from 'zod';

export interface AuthUser {
    id: string;
    email?: string;
}

export type VerifyToken = (token: string) => Promise<AuthUser>;

export interface SupabaseAuthConfig {
    supabaseUrl: string;
    // Solo para proyectos con la llave HS256 heredada; si no, se usa la llave pública (JWKS)
    jwtSecret?: string;
}

const BEARER = /^Bearer ([\w-]+\.[\w-]+\.[\w-]+)$/;

const claimsSchema = z.object({
    sub: z.uuid(),
    email: z.email().optional(),
});

class InvalidClaimsError extends Error {}

// Verifica los access tokens que emite Supabase Auth, los mismos que manda la app.
export function createSupabaseVerifier({
    supabaseUrl,
    jwtSecret,
}: SupabaseAuthConfig): VerifyToken {
    const issuer = `${supabaseUrl.replace(/\/+$/, '')}/auth/v1`;
    const options: JWTVerifyOptions = {
        issuer,
        audience: 'authenticated',
        clockTolerance: 30,
        requiredClaims: ['sub', 'exp'],
    };

    if (jwtSecret) {
        const secret = new TextEncoder().encode(jwtSecret);
        return async (token) => {
            const { payload } = await jwtVerify(token, secret, {
                ...options,
                algorithms: ['HS256'],
            });
            return toUser(payload);
        };
    }

    const jwks = createRemoteJWKSet(new URL(`${issuer}/.well-known/jwks.json`));
    return async (token) => {
        const { payload } = await jwtVerify(token, jwks, {
            ...options,
            algorithms: ['ES256', 'RS256'],
        });
        return toUser(payload);
    };
}

function toUser(payload: JWTPayload): AuthUser {
    const claims = claimsSchema.safeParse(payload);
    if (!claims.success) throw new InvalidClaimsError();
    return { id: claims.data.sub, email: claims.data.email };
}

function isRejectedToken(error: unknown): boolean {
    if (error instanceof InvalidClaimsError) return true;
    return (
        error instanceof errors.JOSEError &&
        !(error instanceof errors.JWKSTimeout)
    );
}

export function authenticate(
    verifyToken: VerifyToken | undefined
): RequestHandler {
    return async (req, res, next) => {
        if (!verifyToken) {
            res.status(503).json({ error: 'AUTH_NOT_CONFIGURED' });
            return;
        }

        const token = BEARER.exec(req.headers.authorization ?? '')?.[1];
        if (!token) {
            res.status(401).json({ error: 'UNAUTHORIZED' });
            return;
        }

        try {
            req.user = await verifyToken(token);
        } catch (error) {
            if (isRejectedToken(error)) {
                res.status(401).json({ error: 'UNAUTHORIZED' });
                return;
            }
            next(error);
            return;
        }
        next();
    };
}
