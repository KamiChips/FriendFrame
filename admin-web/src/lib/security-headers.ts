export interface StaticWebAppConfig {
  globalHeaders?: Record<string, string>;
}

export interface ExpectedOrigins {
  apiUrl?: string;
  supabaseUrl?: string;
}

const REQUIRED_HEADERS: Record<string, string> = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
};

function directive(csp: string, name: string) {
  const entry = csp
    .split(";")
    .map((part) => part.trim().split(/\s+/))
    .find(([key]) => key === name);
  return entry?.slice(1) ?? [];
}

function httpOrigin(url: string) {
  try {
    const { protocol, origin } = new URL(url);
    return protocol === "https:" || protocol === "http:" ? origin : null;
  } catch {
    return null;
  }
}

export function securityHeaderProblems(config: StaticWebAppConfig, expected: ExpectedOrigins) {
  const headers = config.globalHeaders ?? {};
  const csp = headers["Content-Security-Policy"] ?? "";
  const problems: string[] = [];

  for (const [name, value] of Object.entries(REQUIRED_HEADERS)) {
    if (headers[name] !== value)
      problems.push(`${name} debe ser "${value}" y es "${headers[name] ?? "(falta)"}"`);
  }

  if (!csp) return [...problems, "Falta Content-Security-Policy"];
  if (!directive(csp, "frame-ancestors").includes("'none'"))
    problems.push("La CSP debe tener frame-ancestors 'none'");
  if (directive(csp, "script-src").some((source) => source !== "'self'")) {
    problems.push("script-src solo puede permitir 'self'");
  }
  if (csp.includes("unsafe-eval")) problems.push("La CSP no puede permitir 'unsafe-eval'");

  const connect = directive(csp, "connect-src");
  for (const [name, value] of [
    ["API_URL", expected.apiUrl],
    ["SUPABASE_URL", expected.supabaseUrl],
  ] as const) {
    const url = value?.trim();
    if (!url) {
      problems.push(
        `Falta la variable ${name} del repositorio (Settings → Secrets and variables → Actions → Variables): el build quedó sin ella`,
      );
      continue;
    }
    const origin = httpOrigin(url);
    if (!origin) problems.push(`${name} ("${url}") no es una URL http(s) válida: la CSP no puede permitirla`);
    else if (!connect.includes(origin)) problems.push(`connect-src no incluye ${name} (${origin})`);
  }
  return problems;
}
