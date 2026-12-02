import Constants from 'expo-constants';
import { getAccessToken } from '../supabase/helpers/validation';

const TIMEOUT_MS = 10_000;

export type ApiErrorCode =
    | 'ALREADY_REPORTED'
    | 'TOO_MANY_REPORTS'
    | 'VALIDATION_ERROR'
    | 'ACCOUNT_SUSPENDED'
    | 'ACCOUNT_BANNED'
    | 'CANNOT_REPORT_SELF'
    | 'NOT_FOUND'
    | 'UNAUTHORIZED'
    | 'NETWORK_ERROR'
    | 'SERVER_ERROR'
    | 'UNKNOWN';

export class ApiError extends Error {
    constructor(
        public code: ApiErrorCode,
        public status?: number
    ) {
        super(code);
        this.name = 'ApiError';
    }
}

export type AccountSanction =
    { status: 'suspended'; until: Date | null } | { status: 'banned' };

type SanctionListener = (sanction: AccountSanction) => void;

const BODY_CODES = new Set<string>([
    'ALREADY_REPORTED',
    'TOO_MANY_REPORTS',
    'VALIDATION_ERROR',
    'ACCOUNT_SUSPENDED',
    'ACCOUNT_BANNED',
    'CANNOT_REPORT_SELF',
    'NOT_FOUND',
    'UNAUTHORIZED',
]);

const sanctionListeners = new Set<SanctionListener>();

export function onAccountSanction(listener: SanctionListener): () => void {
    sanctionListeners.add(listener);
    return () => {
        sanctionListeners.delete(listener);
    };
}

export function sanctionFrom(
    status: number,
    body: unknown
): AccountSanction | null {
    if (status !== 403) return null;
    const { error, until } = (body ?? {}) as {
        error?: unknown;
        until?: unknown;
    };
    if (error === 'ACCOUNT_BANNED') return { status: 'banned' };
    if (error !== 'ACCOUNT_SUSPENDED') return null;

    const date = typeof until === 'string' ? new Date(until) : null;
    return {
        status: 'suspended',
        until: date && !Number.isNaN(date.getTime()) ? date : null,
    };
}

function getBaseUrl(): string {
    const url = Constants.expoConfig?.extra?.apiUrl;
    if (typeof url !== 'string' || !url.startsWith('https://')) {
        throw new Error(
            'extra.apiUrl must be defined in app config and start with https://'
        );
    }
    return url.replace(/\/+$/, '');
}

function codeFrom(status: number, body: unknown): ApiErrorCode {
    const fromBody = (body as { error?: unknown } | null)?.error;
    if (typeof fromBody === 'string' && BODY_CODES.has(fromBody)) {
        return fromBody as ApiErrorCode;
    }
    if (status === 409) return 'ALREADY_REPORTED';
    if (status === 429) return 'TOO_MANY_REPORTS';
    if (status === 400 || status === 422) return 'VALIDATION_ERROR';
    if (status === 401) return 'UNAUTHORIZED';
    if (status === 404) return 'NOT_FOUND';
    if (status >= 500) return 'SERVER_ERROR';
    return 'UNKNOWN';
}

export async function apiRequest<T>(
    path: string,
    init: RequestInit = {}
): Promise<T> {
    const baseUrl = getBaseUrl();
    const token = await getAccessToken();
    if (!token) throw new ApiError('UNAUTHORIZED', 401);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);

    let res: Response;
    try {
        res = await fetch(`${baseUrl}${path}`, {
            ...init,
            signal: controller.signal,
            headers: {
                'Content-Type': 'application/json',
                Accept: 'application/json',
                Authorization: `Bearer ${token}`,
            },
        });
    } catch {
        throw new ApiError('NETWORK_ERROR');
    } finally {
        clearTimeout(timer);
    }

    const body = await res.json().catch(() => null);

    if (!res.ok) {
        const sanction = sanctionFrom(res.status, body);
        if (sanction)
            sanctionListeners.forEach((listener) => listener(sanction));
        throw new ApiError(codeFrom(res.status, body), res.status);
    }
    return body as T;
}
