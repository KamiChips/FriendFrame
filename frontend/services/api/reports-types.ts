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

export type ReportsErrorCode =
    | 'ALREADY_REPORTED'
    | 'TOO_MANY_REPORTS'
    | 'VALIDATION_ERROR'
    | 'ACCOUNT_SUSPENDED'
    | 'CANNOT_REPORT_SELF'
    | 'NOT_FOUND'
    | 'UNAUTHORIZED'
    | 'NETWORK_ERROR'
    | 'SERVER_ERROR'
    | 'UNKNOWN';

export class ReportsApiError extends Error {
    constructor(
        public code: ReportsErrorCode,
        public status?: number
    ) {
        super(code);
        this.name = 'ReportsApiError';
    }
}
