export interface CspOrigins {
  apiUrl?: string;
  supabaseUrl?: string;
  blobUrl?: string;
}

function originOf(url: string | undefined) {
  if (!url) return null;
  try {
    const { protocol, origin } = new URL(url);
    return protocol === "https:" || protocol === "http:" ? origin : null;
  } catch {
    return null;
  }
}

export function contentSecurityPolicy({ apiUrl, supabaseUrl, blobUrl }: CspOrigins) {
  const api = originOf(apiUrl);
  const supabase = originOf(supabaseUrl);
  const blob = originOf(blobUrl);
  const media = [supabase, blob].filter((origin): origin is string => origin !== null);
  const connect = [api, supabase].filter((origin): origin is string => origin !== null);

  const directives: Record<string, string[]> = {
    "default-src": ["'self'"],
    "script-src": ["'self'"],
    "style-src": ["'self'", "'unsafe-inline'"],
    "img-src": ["'self'", "data:", ...media],
    "media-src": ["'self'", ...media],
    "font-src": ["'self'"],
    "connect-src": ["'self'", ...connect],
    "object-src": ["'none'"],
    "base-uri": ["'self'"],
    "form-action": ["'self'"],
    "frame-ancestors": ["'none'"],
  };

  return Object.entries(directives)
    .map(([name, sources]) => `${name} ${[...new Set(sources)].join(" ")}`)
    .join("; ");
}
