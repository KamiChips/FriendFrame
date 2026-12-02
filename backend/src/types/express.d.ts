import type { StaffRole } from '../db/staff-roles.js';

declare global {
    namespace Express {
        interface Request {
            user?: { id: string; email?: string };
            staffRole?: StaffRole | null;
        }
    }
}

export {};
