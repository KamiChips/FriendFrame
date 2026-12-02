import { apiRequest } from './client';
import { CreateReportInput, CreatedReport, MyReport } from './reports-types';

// API Publica
export function createReport(input: CreateReportInput): Promise<CreatedReport> {
    return apiRequest<CreatedReport>('/reports', {
        method: 'POST',
        body: JSON.stringify(input),
    });
}

export function getMyReports(): Promise<MyReport[]> {
    return apiRequest<MyReport[]>('/reports/me');
}
