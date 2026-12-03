import { createHmac } from "node:crypto";

export const AUTH_PORT = 54321;
export const AUTH_URL = `http://localhost:${AUTH_PORT}`;
export const API_PORT = 3100;
export const API_URL = `http://localhost:${API_PORT}`;
export const PANEL_PORT = 4174;
export const DATABASE_URL =
  process.env.E2E_DATABASE_URL ?? "postgresql://postgres:postgres@localhost:5432/friendframe";
export const BLOB_CONNECTION_STRING = process.env.E2E_BLOB_CONNECTION_STRING ?? "UseDevelopmentStorage=true";
export const E2E_PASSWORD = "e2e-password";
export const JWT_SECRET = process.env.E2E_JWT_SECRET ?? "e2e-secret-solo-para-pruebas-locales-0001";

const base64url = (value: string | Buffer) => Buffer.from(value).toString("base64url");

export function signAccessToken(userId: string, email: string, ttlSeconds = 3600) {
  const now = Math.floor(Date.now() / 1000);
  const header = base64url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const payload = base64url(
    JSON.stringify({
      sub: userId,
      email,
      role: "authenticated",
      aud: "authenticated",
      iss: `${AUTH_URL}/auth/v1`,
      iat: now,
      exp: now + ttlSeconds,
    }),
  );
  const signature = createHmac("sha256", JWT_SECRET).update(`${header}.${payload}`).digest("base64url");
  return `${header}.${payload}.${signature}`;
}

export const emailFor = (userId: string) => `${userId}@e2e.test`;
