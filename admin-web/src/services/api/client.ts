export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
  ) {
    super(code);
    this.name = "ApiError";
  }
}

export const NO_SESSION = "NO_SESSION";

export const isNoSession = (error: unknown) => error instanceof ApiError && error.code === NO_SESSION;

export const isUnauthorized = (error: unknown) => error instanceof ApiError && error.status === 401;

type Handler = () => void;
let unauthorizedHandler: Handler | null = null;

export function onUnauthorized(handler: Handler) {
  unauthorizedHandler = handler;
  return () => {
    if (unauthorizedHandler === handler) unauthorizedHandler = null;
  };
}

export interface RequestOptions {
  method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  body?: unknown;
  signal?: AbortSignal;
  notifyUnauthorized?: boolean;
}

export interface ApiClientConfig {
  baseUrl: string;
  getToken?: () => Promise<string | null>;
}

export type ApiClient = <T>(path: string, options?: RequestOptions) => Promise<T>;

async function errorCode(res: Response) {
  const body: unknown = await res.json().catch(() => null);
  const code = (body as { error?: unknown } | null)?.error;
  return typeof code === "string" ? code : "UNKNOWN";
}

export function createApiClient({ baseUrl, getToken }: ApiClientConfig): ApiClient {
  const root = baseUrl.replace(/\/+$/, "");

  return async (path, { method = "GET", body, signal, notifyUnauthorized = true } = {}) => {
    const headers: Record<string, string> = { Accept: "application/json" };

    if (getToken) {
      const token = await getToken();
      if (!token) throw new ApiError(401, NO_SESSION);
      headers.Authorization = `Bearer ${token}`;
    }
    if (body !== undefined) headers["Content-Type"] = "application/json";

    const res = await fetch(`${root}${path}`, {
      method,
      signal,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });

    if (!res.ok) {
      const error = new ApiError(res.status, await errorCode(res));
      if (res.status === 401 && notifyUnauthorized) unauthorizedHandler?.();
      throw error;
    }
    return res.json();
  };
}
