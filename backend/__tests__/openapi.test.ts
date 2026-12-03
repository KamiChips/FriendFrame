import { readdir, readFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import SwaggerParser from '@apidevtools/swagger-parser';
import type { OpenAPIV3_1 } from 'openapi-types';
import { beforeAll, describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('..', import.meta.url));
const SPEC = join(root, 'openapi.yaml');
const ROUTES = join(root, 'src', 'routes');
const METHODS = ['get', 'post', 'put', 'patch', 'delete'] as const;
const ROUTE_CALL = /router\.(get|post|put|patch|delete)\(\s*'([^']+)'/g;

const prefixFor = (file: string) => {
    const path = relative(ROUTES, file).split(sep).join('/');
    if (path.startsWith('admin/')) return '/admin';
    if (path === 'health.ts') return '/health';
    return '';
};

const toOpenApiPath = (prefix: string, path: string) =>
    (prefix + (path === '/' ? '' : path)).replace(/:(\w+)/g, '{$1}');

async function routesInCode() {
    const entries = await readdir(ROUTES, {
        recursive: true,
        withFileTypes: true,
    });
    const routes: string[] = [];
    for (const entry of entries) {
        if (!entry.isFile() || !entry.name.endsWith('.ts')) continue;
        const file = join(entry.parentPath, entry.name);
        const source = await readFile(file, 'utf8');
        for (const [, method, path] of source.matchAll(ROUTE_CALL)) {
            routes.push(
                `${method!.toUpperCase()} ${toOpenApiPath(prefixFor(file), path!)}`
            );
        }
    }
    return routes.sort();
}

describe('openapi.yaml', () => {
    let spec: OpenAPIV3_1.Document;
    const operations: {
        route: string;
        operation: OpenAPIV3_1.OperationObject;
    }[] = [];

    beforeAll(async () => {
        spec = (await SwaggerParser.parse(SPEC)) as OpenAPIV3_1.Document;
        for (const [path, item] of Object.entries(spec.paths ?? {})) {
            for (const method of METHODS) {
                const operation = item?.[method];
                if (operation) {
                    operations.push({
                        route: `${method.toUpperCase()} ${path}`,
                        operation,
                    });
                }
            }
        }
    });

    it('es un documento OpenAPI válido con todas sus referencias resueltas', async () => {
        await expect(
            SwaggerParser.validate(structuredClone(spec))
        ).resolves.toBeDefined();
    });

    it('documenta exactamente las rutas que existen en el código', async () => {
        expect(operations.map(({ route }) => route).sort()).toEqual(
            await routesInCode()
        );
    });

    it('solo /health es pública y toda ruta protegida documenta el 401', () => {
        const isPublic = (operation: OpenAPIV3_1.OperationObject) =>
            operation.security?.length === 0;
        expect(
            operations
                .filter(({ operation }) => isPublic(operation))
                .map(({ route }) => route)
        ).toEqual(['GET /health']);
        for (const { route, operation } of operations) {
            if (isPublic(operation)) continue;
            expect(operation.responses, route).toHaveProperty('401');
            expect(operation.responses, route).toHaveProperty('403');
        }
    });

    it('no publica secretos ni enlaces firmados', async () => {
        const text = await readFile(SPEC, 'utf8');
        expect(text).not.toMatch(/[?&]sig=|AccountKey=|postgres(ql)?:\/\//i);
    });
});
