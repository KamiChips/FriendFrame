import Constants from 'expo-constants';
import { getAccessToken } from '../supabase/helpers/validation';
import {
    CreateReportInput,
    CreatedReport,
    MyReport,
    ReportsErrorCode,
    ReportsApiError,
} from './reports-types';

const TIMEOUT_MS = 10_000;

const BODY_CODES = new Set<string>([
    'ALREADY_REPORTED',
    'TOO_MANY_REPORTS',
    'VALIDATION_ERROR',
    'ACCOUNT_SUSPENDED',
    'CANNOT_REPORT_SELF',
    'NOT_FOUND',
    'UNAUTHORIZED',
]);

function getBaseUrl(): string {
    const url = Constants.expoConfig?.extra?.apiUrl;
    if (typeof url !== 'string' || !url.startsWith('https://')) {
        throw new Error(
            'extra.apiUrl must be defined in app config and start with https://'
        );
    }
    return url.replace(/\/+$/, '');
}

function codeFrom(status: number, body: unknown): ReportsErrorCode {
    const fromBody = (body as { error?: unknown } | null)?.error;
    if (typeof fromBody === 'string' && BODY_CODES.has(fromBody)) {
        return fromBody as ReportsErrorCode;
    }
    if (status === 409) return 'ALREADY_REPORTED';
    if (status === 429) return 'TOO_MANY_REPORTS';
    if (status === 400 || status === 422) return 'VALIDATION_ERROR';
    if (status === 401) return 'UNAUTHORIZED';
    if (status === 404) return 'NOT_FOUND';
    if (status >= 500) return 'SERVER_ERROR';
    return 'UNKNOWN';
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const baseUrl = getBaseUrl();
    const token = await getAccessToken();
    if (!token) throw new ReportsApiError('UNAUTHORIZED', 401);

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
        throw new ReportsApiError('NETWORK_ERROR');
    } finally {
        clearTimeout(timer);
    }

    const body = await res.json().catch(() => null);

    if (!res.ok)
        throw new ReportsApiError(codeFrom(res.status, body), res.status);
    return body as T;
}

// API Publica
export function createReport(input: CreateReportInput): Promise<CreatedReport> {
    return request<CreatedReport>('/reports', {
        method: 'POST',
        body: JSON.stringify(input),
    });
}

export function getMyReports(): Promise<MyReport[]> {
    return request<MyReport[]>('/reports/me');
}
