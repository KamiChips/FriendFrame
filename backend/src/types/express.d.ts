import type { StaffRole } from '../db/staff-roles.js';

declare global {
    namespace Express {
        interface Request {
            user?: { id: string; email?: string };
            // undefined = todavía no se consulta; null = sin rol
            staffRole?: StaffRole | null;
        }
    }
}

export {};
