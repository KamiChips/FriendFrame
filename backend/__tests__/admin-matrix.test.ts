import express, { type RequestHandler, type Router } from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import type { AccountStatus } from '../src/db/account-status.js';
import type { StaffRole } from '../src/db/staff-roles.js';
import type { Database, Queryable } from '../src/db/with-user.js';
import { adminRouter } from '../src/routes/admin/index.js';

const MATRIX: Record<string, StaffRole> = {
    'GET /me': 'moderator',
    'GET /metrics': 'moderator',
    'GET /audit': 'admin',
    'GET /roles': 'admin',
    'POST /roles': 'admin',
    'DELETE /roles/:userId': 'admin',
    'GET /reports': 'moderator',
    'GET /reports/:id': 'moderator',
    'POST /reports/:id/claim': 'moderator',
    'POST /reports/:id/actions': 'moderator',
    'GET /users': 'moderator',
    'GET /users/:id': 'moderator',
    'GET /users/:id/hidden-content': 'moderator',
    'POST /users/:id/restore': 'moderator',
    'POST /content/:type/:id/restore': 'moderator',
};

type Persona =
    'anonimo' | 'usuario' | 'moderador' | 'admin' | 'suspendido' | 'baneado';

const ROLES: Record<string, StaffRole> = {
    moderador: 'moderator',
    admin: 'admin',
    suspendido: 'moderator',
    baneado: 'admin',
};

const ACCOUNTS: Record<string, AccountStatus> = {
    suspendido: {
        status: 'suspended',
        suspendedUntil: new Date(Date.now() + 86_400_000),
    },
    baneado: { status: 'banned', suspendedUntil: null },
};

const db: Database = {
    withUser: (userId, fn) =>
        fn({
            query: async () => ({
                rows: [
                    {
                        user_id: userId,
                        username: userId,
                        full_name: userId,
                        profile_pic: null,
                    },
                ],
            }),
        } as unknown as Queryable),
    withSystem: (fn) =>
        fn({ query: async () => ({ rows: [] }) } as unknown as Queryable),
};

const app = createApp({
    nodeEnv: 'test',
    db,
    verifyToken: async (token) => ({ id: token.split('.')[0] ?? '' }),
    getStaffRole: async (userId) => ROLES[userId] ?? null,
    getAccountStatus: async (userId) =>
        ACCOUNTS[userId] ?? { status: 'active', suspendedUntil: null },
});

interface Layer {
    rawPath?: string;
    route?: { path: string; methods: Record<string, boolean> };
    handle: { stack?: Layer[] };
}

function listRoutes(router: Router, prefix = ''): string[] {
    return (router as unknown as { stack: Layer[] }).stack.flatMap((layer) => {
        if (layer.route) {
            return Object.keys(layer.route.methods).map(
                (method) =>
                    `${method.toUpperCase()} ${prefix}${layer.route!.path}`
            );
        }
        if (layer.handle.stack) {
            const path =
                layer.rawPath && layer.rawPath !== '/' ? layer.rawPath : '';
            return listRoutes(layer.handle as unknown as Router, prefix + path);
        }
        return [];
    });
}

const passThrough: RequestHandler = (_req, _res, next) => next();
const buildAdminRouter = () =>
    adminRouter({
        authenticate: passThrough,
        checkAccountStatus: passThrough,
        requireRole: () => passThrough,
        db,
    });

function expected(persona: Persona, minimum: StaffRole) {
    switch (persona) {
        case 'anonimo':
            return { status: 401, error: 'UNAUTHORIZED' };
        case 'usuario':
            return { status: 403, error: 'FORBIDDEN' };
        case 'suspendido':
            return { status: 403, error: 'ACCOUNT_SUSPENDED' };
        case 'baneado':
            return { status: 403, error: 'ACCOUNT_BANNED' };
        case 'moderador':
            return minimum === 'moderator'
                ? null
                : { status: 403, error: 'FORBIDDEN' };
        case 'admin':
            return null;
    }
}

const PERSONAS: Persona[] = [
    'anonimo',
    'usuario',
    'moderador',
    'admin',
    'suspendido',
    'baneado',
];

const cases = Object.entries(MATRIX).flatMap(([route, minimum]) =>
    PERSONAS.map((persona) => ({ route, minimum, persona }))
);

describe('matriz de autorización de /admin', () => {
    it('cada ruta de /admin está en la matriz y viceversa', () => {
        expect(listRoutes(buildAdminRouter()).sort()).toEqual(
            Object.keys(MATRIX).sort()
        );
    });

    it('detecta una ruta nueva que no está en la matriz', () => {
        const router = buildAdminRouter();
        router.get('/test', passThrough);
        const nested = express.Router();
        nested.post('/:id', passThrough);
        router.use('/extra', nested);

        const unlisted = listRoutes(router).filter(
            (route) => !(route in MATRIX)
        );
        expect(unlisted.sort()).toEqual(['GET /test', 'POST /extra/:id']);
    });

    it.each(cases)(
        '$route como $persona',
        async ({ route, minimum, persona }) => {
            const [method, path] = route.split(' ') as [string, string];
            const url = `/admin${path.replace(/:\w+/g, '3f1c2a5e-8b7d-4c6a-9e2f-1a2b3c4d5e6f')}`;
            let req = request(app)[method.toLowerCase() as 'get'](url);
            if (persona !== 'anonimo') {
                req = req.set('Authorization', `Bearer ${persona}.e30.firma`);
            }
            const res = await req;

            const denied = expected(persona, minimum);
            if (denied) {
                expect(res.status).toBe(denied.status);
                expect(res.body.error).toBe(denied.error);
            } else {
                expect([401, 403]).not.toContain(res.status);
            }
        }
    );
});
