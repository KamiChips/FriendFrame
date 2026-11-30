import {
    ReportTargetType,
    ReportReason,
    ReportsErrorCode,
} from '../services/api/reports-types';

export const GRADIENTS = {
    light: ['#30C2D9', '#FF9B42'],
    dark: ['#AA3E14', '#115A67'],
} as const;
export const PLACEHOLDER = { light: '#18224099', dark: '#FAFAFA99' }; // background.dark / light at ~60%
export const SPINNER = { light: '#182240', dark: '#FAFAFA' };

export const TARGET_LABELS: Record<ReportTargetType, string> = {
    post: 'post',
    fragment: 'fragment',
    comment: 'comment',
    message: 'message',
    profile: 'profile',
};

export const REASONS: { value: ReportReason; label: string }[] = [
    { value: 'spam', label: 'Spam' },
    { value: 'scam', label: 'Scam' },
    { value: 'false account', label: 'False account' },
    { value: 'bullying', label: 'Bullying' },
    { value: 'hate speech', label: 'Hate speech' },
    { value: 'explicit content', label: 'Explicit content' },
];

export const ERROR_MESSAGES: Partial<Record<ReportsErrorCode, string>> = {
    ALREADY_REPORTED: "You've already reported this.",
    TOO_MANY_REPORTS: "You've sent too many reports. Please try again later.",
    ACCOUNT_SUSPENDED: "Your account can't submit reports right now.",
    CANNOT_REPORT_SELF: "You can't report your own content.",
    NOT_FOUND: 'This content is no longer available.',
    NETWORK_ERROR: 'No connection. Check your internet and try again.',
    VALIDATION_ERROR: "Something in your report isn't valid. Please check it.",
    UNAUTHORIZED: 'Your session expired. Please sign in again.',
};
export const FALLBACK_ERROR = 'Something went wrong. Please try again.';
