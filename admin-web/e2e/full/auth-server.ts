import { createServer, type IncomingMessage, type ServerResponse } from "node:http";

import { AUTH_PORT, E2E_PASSWORD, signAccessToken } from "./env.ts";

const UUID_EMAIL = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})@e2e\.test$/;
const TTL = 3600;

function send(res: ServerResponse, status: number, body?: unknown) {
  res.writeHead(status, {
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "*",
    "access-control-allow-methods": "GET, POST, OPTIONS",
    "content-type": "application/json",
  });
  res.end(body === undefined ? undefined : JSON.stringify(body));
}

async function readJson(req: IncomingMessage) {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>;
  } catch {
    return {};
  }
}

createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", `http://localhost:${AUTH_PORT}`);
  if (req.method === "OPTIONS") return send(res, 204);
  if (req.method === "GET" && url.pathname === "/health") return send(res, 200, { ok: true });

  if (
    req.method === "POST" &&
    url.pathname === "/auth/v1/token" &&
    url.searchParams.get("grant_type") === "password"
  ) {
    const { email, password } = await readJson(req);
    const match = typeof email === "string" ? UUID_EMAIL.exec(email) : null;
    if (!match || password !== E2E_PASSWORD) {
      return send(res, 400, { error: "invalid_grant", error_description: "Invalid login credentials" });
    }
    const id = match[1]!;
    return send(res, 200, {
      access_token: signAccessToken(id, email as string, TTL),
      token_type: "bearer",
      expires_in: TTL,
      expires_at: Math.floor(Date.now() / 1000) + TTL,
      refresh_token: `refresh-${id}`,
      user: { id, aud: "authenticated", role: "authenticated", email, app_metadata: {}, user_metadata: {} },
    });
  }

  if (req.method === "POST" && url.pathname === "/auth/v1/logout") return send(res, 204);
  return send(res, 404, { error: "not_found" });
}).listen(AUTH_PORT);
