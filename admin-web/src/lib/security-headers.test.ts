import { contentSecurityPolicy } from "./csp";
import { securityHeaderProblems, type StaticWebAppConfig } from "./security-headers";

const API = "https://ca-friendframe-api.azurecontainerapps.io";
const SUPABASE = "https://abc.supabase.co";

function built(apiUrl: string | undefined, overrides: Record<string, string> = {}): StaticWebAppConfig {
  return {
    globalHeaders: {
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "Referrer-Policy": "no-referrer",
      "Content-Security-Policy": contentSecurityPolicy({ apiUrl, supabaseUrl: SUPABASE }),
      ...overrides,
    },
  };
}

describe("verificación de headers del build", () => {
  test("acepta el build con la API y los headers esperados", () => {
    expect(securityHeaderProblems(built(API), { apiUrl: API, supabaseUrl: SUPABASE })).toEqual([]);
  });

  test.each([`${API}/`, `${API}/api`, `${API}\n`, ` ${API} `])(
    "compara por origen aunque API_URL traiga ruta o espacios (%j)",
    (apiUrl) => {
      expect(securityHeaderProblems(built(apiUrl), { apiUrl, supabaseUrl: SUPABASE })).toEqual([]);
    },
  );

  test("explica cuando API_URL no tiene esquema", () => {
    const apiUrl = "ca-friendframe-api.azurecontainerapps.io";
    expect(securityHeaderProblems(built(apiUrl), { apiUrl, supabaseUrl: SUPABASE })).toEqual([
      `API_URL ("${apiUrl}") no es una URL http(s) válida: la CSP no puede permitirla`,
    ]);
  });

  test("detecta que la CSP se generó con otra API", () => {
    expect(
      securityHeaderProblems(built("https://otra-api.example.com"), { apiUrl: API, supabaseUrl: SUPABASE }),
    ).toEqual([`connect-src no incluye API_URL (${API})`]);
  });

  test("falla con un mensaje claro si el build se hizo sin las variables del repositorio", () => {
    const withoutVariables = built(undefined, { "Content-Security-Policy": contentSecurityPolicy({}) });
    expect(securityHeaderProblems(withoutVariables, { apiUrl: "", supabaseUrl: undefined })).toEqual([
      "Falta la variable API_URL del repositorio (Settings → Secrets and variables → Actions → Variables): el build quedó sin ella",
      "Falta la variable SUPABASE_URL del repositorio (Settings → Secrets and variables → Actions → Variables): el build quedó sin ella",
    ]);
  });

  test("rechaza headers débiles", () => {
    const weak = built(API, {
      "X-Frame-Options": "SAMEORIGIN",
      "Content-Security-Policy": "default-src 'self'; script-src 'self' 'unsafe-eval'; frame-ancestors *",
    });
    expect(securityHeaderProblems(weak, { apiUrl: API, supabaseUrl: SUPABASE })).toEqual([
      'X-Frame-Options debe ser "DENY" y es "SAMEORIGIN"',
      "La CSP debe tener frame-ancestors 'none'",
      "script-src solo puede permitir 'self'",
      "La CSP no puede permitir 'unsafe-eval'",
      `connect-src no incluye API_URL (${API})`,
      `connect-src no incluye SUPABASE_URL (${SUPABASE})`,
    ]);
  });

  test("falla si el build no tiene CSP", () => {
    expect(securityHeaderProblems({ globalHeaders: {} }, {})).toEqual([
      'X-Content-Type-Options debe ser "nosniff" y es "(falta)"',
      'X-Frame-Options debe ser "DENY" y es "(falta)"',
      'Referrer-Policy debe ser "no-referrer" y es "(falta)"',
      "Falta Content-Security-Policy",
    ]);
  });
});
