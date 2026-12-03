import { randomBytes } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
    authenticate,
    createSupabaseVerifier,
    type VerifyToken,
} from '../src/middleware/authenticate.js';

const SUPABASE_URL = 'https://proyecto.supabase.co';
const ISSUER = `${SUPABASE_URL}/auth/v1`;
const SECRET = randomBytes(32).toString('base64url');
const USER_ID = '3f1c2a5e-8b7d-4c6a-9e2f-1a2b3c4d5e6f';

function appWith(verifyToken: VerifyToken | undefined) {
    const app = express();
    app.get('/privado', authenticate(verifyToken), (req, res) => {
        res.json({ user: req.user });
    });
    return app;
}

function hs256(claims: Record<string, unknown> = {}, secret = SECRET) {
    const now = Math.floor(Date.now() / 1000);
    return new SignJWT({
        sub: USER_ID,
        email: 'ana@ejemplo.com',
        iss: ISSUER,
        aud: 'authenticated',
        iat: now,
        exp: now + 3600,
        ...claims,
    })
        .setProtectedHeader({ alg: 'HS256' })
        .sign(new TextEncoder().encode(secret));
}

const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

describe('authenticate con la llave HS256 de Supabase', () => {
    const app = appWith(
        createSupabaseVerifier({ supabaseUrl: SUPABASE_URL, jwtSecret: SECRET })
    );

    it('sin header Authorization → 401', async () => {
        const res = await request(app).get('/privado');
        expect(res.status).toBe(401);
        expect(res.body).toEqual({ error: 'UNAUTHORIZED' });
    });

    it('token vencido → 401', async () => {
        const now = Math.floor(Date.now() / 1000);
        const token = await hs256({ iat: now - 7200, exp: now - 3600 });
        const res = await request(app).get('/privado').set(bearer(token));
        expect(res.status).toBe(401);
    });

    it('firmado con otro secreto → 401', async () => {
        const token = await hs256(
            {},
            'otro-secreto-de-al-menos-32-caracteres!!'
        );
        const res = await request(app).get('/privado').set(bearer(token));
        expect(res.status).toBe(401);
    });

    it('alg none → 401', async () => {
        const encode = (value: object) =>
            Buffer.from(JSON.stringify(value)).toString('base64url');
        const now = Math.floor(Date.now() / 1000);
        const token = `${encode({ alg: 'none', typ: 'JWT' })}.${encode({
            sub: USER_ID,
            iss: ISSUER,
            aud: 'authenticated',
            exp: now + 3600,
        })}.`;
        const res = await request(app).get('/privado').set(bearer(token));
        expect(res.status).toBe(401);
    });

    it('token válido → 200 con el id del sub', async () => {
        const res = await request(app)
            .get('/privado')
            .set(bearer(await hs256()));
        expect(res.status).toBe(200);
        expect(res.body.user).toEqual({
            id: USER_ID,
            email: 'ana@ejemplo.com',
        });
    });

    it('otro emisor o audiencia → 401', async () => {
        const otherIssuer = await hs256({
            iss: 'https://otro.supabase.co/auth/v1',
        });
        const anon = await hs256({ aud: 'anon' });
        for (const token of [otherIssuer, anon]) {
            const res = await request(app).get('/privado').set(bearer(token));
            expect(res.status).toBe(401);
        }
    });

    it('sin sub válido (como la anon key) → 401', async () => {
        const token = await hs256({ sub: 'anon' });
        const res = await request(app).get('/privado').set(bearer(token));
        expect(res.status).toBe(401);
    });

    it('esquema distinto de Bearer → 401', async () => {
        const res = await request(app)
            .get('/privado')
            .set('Authorization', `Basic ${await hs256()}`);
        expect(res.status).toBe(401);
    });
});

describe('authenticate con la llave pública de Supabase (JWKS)', () => {
    let server: Server;
    let supabaseUrl: string;
    let sign: (claims?: Record<string, unknown>) => Promise<string>;

    beforeAll(async () => {
        const { publicKey, privateKey } = await generateKeyPair('ES256');
        const jwk = {
            ...(await exportJWK(publicKey)),
            kid: 'k1',
            alg: 'ES256',
        };

        server = createServer((req, res) => {
            res.setHeader('Content-Type', 'application/json');
            res.end(
                JSON.stringify(
                    req.url === '/auth/v1/.well-known/jwks.json'
                        ? { keys: [jwk] }
                        : {}
                )
            );
        });
        await new Promise<void>((resolve) =>
            server.listen(0, '127.0.0.1', resolve)
        );
        supabaseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

        sign = (claims = {}) =>
            new SignJWT(claims)
                .setProtectedHeader({ alg: 'ES256', kid: 'k1' })
                .setSubject(USER_ID)
                .setIssuer(`${supabaseUrl}/auth/v1`)
                .setAudience('authenticated')
                .setExpirationTime('1h')
                .sign(privateKey);
    });

    afterAll(
        () => new Promise<void>((resolve) => server.close(() => resolve()))
    );

    it('token válido → 200', async () => {
        const app = appWith(createSupabaseVerifier({ supabaseUrl }));
        const res = await request(app)
            .get('/privado')
            .set(bearer(await sign()));
        expect(res.status).toBe(200);
        expect(res.body.user.id).toBe(USER_ID);
    });

    it('token HS256 cuando se espera la llave pública → 401', async () => {
        const app = appWith(createSupabaseVerifier({ supabaseUrl }));
        const res = await request(app)
            .get('/privado')
            .set(bearer(await hs256()));
        expect(res.status).toBe(401);
    });
});

describe('authenticate sin configurar', () => {
    it('responde 503 AUTH_NOT_CONFIGURED', async () => {
        const res = await request(appWith(undefined))
            .get('/privado')
            .set(bearer(await hs256()));
        expect(res.status).toBe(503);
        expect(res.body).toEqual({ error: 'AUTH_NOT_CONFIGURED' });
    });
});
