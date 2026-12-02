import { apiRequest } from './client';

export async function isAccountActive(): Promise<boolean> {
    try {
        await apiRequest<{ status: 'active' }>('/me/status');
        return true;
    } catch {
        return false;
    }
}
