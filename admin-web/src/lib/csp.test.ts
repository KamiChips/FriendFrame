import { contentSecurityPolicy } from "./csp";

const directive = (policy: string, name: string) =>
  policy
    .split("; ")
    .find((part) => part.startsWith(`${name} `))
    ?.split(" ")
    .slice(1);

describe("Content-Security-Policy del panel", () => {
  const policy = contentSecurityPolicy({
    apiUrl: "https://ca-friendframe-api.azurecontainerapps.io/",
    supabaseUrl: "https://abc.supabase.co",
    blobUrl: "https://stfriendframe.blob.core.windows.net/moderation-evidence",
  });

  test("solo conecta con la API y Supabase", () => {
    expect(directive(policy, "connect-src")).toEqual([
      "'self'",
      "https://ca-friendframe-api.azurecontainerapps.io",
      "https://abc.supabase.co",
    ]);
  });

  test("las imágenes y videos vienen de Supabase y del Blob de evidencias", () => {
    expect(directive(policy, "img-src")).toEqual([
      "'self'",
      "data:",
      "https://abc.supabase.co",
      "https://stfriendframe.blob.core.windows.net",
    ]);
    expect(directive(policy, "media-src")).toContain("https://stfriendframe.blob.core.windows.net");
  });

  test("no permite scripts inline, eval ni cargarse en un iframe", () => {
    expect(directive(policy, "script-src")).toEqual(["'self'"]);
    expect(policy).not.toContain("unsafe-eval");
    expect(directive(policy, "frame-ancestors")).toEqual(["'none'"]);
    expect(directive(policy, "object-src")).toEqual(["'none'"]);
  });

  test("ignora URLs vacías o con otro esquema", () => {
    const local = contentSecurityPolicy({ apiUrl: "javascript:alert(1)", supabaseUrl: "" });
    expect(directive(local, "connect-src")).toEqual(["'self'"]);
    expect(local).not.toContain("javascript");
  });
});
