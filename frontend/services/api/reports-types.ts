export type ReportTargetType =
    'post' | 'fragment' | 'comment' | 'message' | 'profile';

export type ReportReason =
    | 'spam'
    | 'scam'
    | 'false account'
    | 'bullying'
    | 'hate speech'
    | 'explicit content';

export interface CreateReportInput {
    target_id: string;
    target_type: ReportTargetType;
    reason: ReportReason;
    details?: string;
}

export interface CreatedReport {
    report_id: string;
    status: string;
}

export interface MyReport {
    report_id: string;
    target_type: ReportTargetType;
    reason: ReportReason;
    status: string;
    created_at: string;
}

export { ApiError as ReportsApiError } from './client';
export type { ApiErrorCode as ReportsErrorCode } from './client';
