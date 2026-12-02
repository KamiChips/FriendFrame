export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    public readonly body: unknown = null,
  ) {
    super(code);
    this.name = "ApiError";
  }
}

export const NO_SESSION = "NO_SESSION";

export const isNoSession = (error: unknown) => error instanceof ApiError && error.code === NO_SESSION;

export type SessionEndReason = "expired" | "suspended" | "banned";

type Handler = (reason: SessionEndReason) => void;
let sessionEndHandler: Handler | null = null;

export function onSessionEnd(handler: Handler) {
  sessionEndHandler = handler;
  return () => {
    if (sessionEndHandler === handler) sessionEndHandler = null;
  };
}

export function sessionEndReasonOf(error: unknown): SessionEndReason | null {
  if (!(error instanceof ApiError) || error.code === NO_SESSION) return null;
  if (error.status === 401) return "expired";
  if (error.status === 403 && error.code === "ACCOUNT_SUSPENDED") return "suspended";
  if (error.status === 403 && error.code === "ACCOUNT_BANNED") return "banned";
  return null;
}

export interface RequestOptions {
  method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  body?: unknown;
  signal?: AbortSignal;
  notifySessionEnd?: boolean;
}

export interface ApiClientConfig {
  baseUrl: string;
  getToken?: () => Promise<string | null>;
}

export type ApiClient = <T>(path: string, options?: RequestOptions) => Promise<T>;

async function toApiError(res: Response) {
  const body: unknown = await res.json().catch(() => null);
  const code = (body as { error?: unknown } | null)?.error;
  return new ApiError(res.status, typeof code === "string" ? code : "UNKNOWN", body);
}

export function createApiClient({ baseUrl, getToken }: ApiClientConfig): ApiClient {
  const root = baseUrl.replace(/\/+$/, "");

  return async (path, { method = "GET", body, signal, notifySessionEnd = true } = {}) => {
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
      const error = await toApiError(res);
      const reason = sessionEndReasonOf(error);
      if (reason && notifySessionEnd) sessionEndHandler?.(reason);
      throw error;
    }
    const text = await res.text();
    return text ? JSON.parse(text) : undefined;
  };
}
