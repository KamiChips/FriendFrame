import type { ChartBar, Metric, ReasonShare } from "@/types/moderation";
import { queryOptions  } from "@tanstack/react-query";

const API_URL = import.meta.env.VITE_API_URL ?? "http://localhost:3000";

export interface AdminMetrics {
    generated_at: string;
    open_reports: { pending: number; in_review: number; total: number };
    resolved_per_week: { week_start: string; count: number }[];
    reports_by_reason: { reason: string; count: number }[];
    users: { suspended: number; banned: number };
    avg_resolution_time_hours: number | null;
}

export async function getAdminMetrics(signal?: AbortSignal): Promise<AdminMetrics> {
    const res = await fetch(`${API_URL}/admin/metrics`, {
        signal,
        headers: {
            Accept: "application/json",
            // TODO (F3-13): Autorization: `Bearer ${token}`
        },
    });

    if (!res.ok) {
        throw new Error(`GET /admin/metrics failed with status ${res.status}`);
    }

    return (await res.json()) as AdminMetrics;
}

export const adminMetricQuery = () => 
    queryOptions({
        queryKey: ["admin", "metrics"],
        queryFn: ({ signal }) => getAdminMetrics(signal),
        staleTime: 60_000,
    });

export function toDashboardMetrics(m: AdminMetrics): Metric[] {
    return[
        {
            id: "open",
            label: "Open reports",
            value: String(m.open_reports.total),
            icon: "flag",
            caption: "${m.open_reports.pending} pending · ${m.open_reports.in_review} in review"
        },
        {
            id: "suspended",
            label: "Suspended users",
            value: String(m.users.suspended),
            icon: "user-minus",
            caption: "Currently suspended"
        },
        {
            id: "banned",
            label: "Banned users",
            value: String(m.users.banned),
            icon: "shield-ban",
            caption: "Currently banned"
        },
        {
            id: "resolution",
            label: "Avg. resolution time",
            value: m.avg_resolution_time_hours === null ? "—" : `${m.avg_resolution_time_hours} h`,
            icon: "timer",
            caption: "Average per report",
        },
    ] as Metric[];
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// "2026-10-05" -> "Oct 5" (sin pasar por Date para evitar desfases de zona horaria)
function shortWeekLabel(isoDate: string): string {
    const [, month, day] = isoDate.split("-").map(Number);
    return `${MONTHS[month - 1]} ${day}`;
}

export function toWeeklyBars(m: AdminMetrics): ChartBar[] {
    return m.resolved_per_week.map((w) => ({
        label: shortWeekLabel(w.week_start),
        value: w.count,
    }));
}

// "Inappropriate content" -> "inappropriate_content"
function humanizeReason(reason: String): string {
    const text = reason .replace(/_/g, " ");
    return text.charAt(0).toUpperCase() + text.slice(1);
}

// Convierte a porcentajes
export function toReasonSlices(m: AdminMetrics): ReasonShare[] {
    const total = m.reports_by_reason.reduce((sum, r) => sum + r.count, 0);
    if (total === 0) return [];

    const rows = m.reports_by_reason.map(r => {
        const exact = (r.count / total) * 100;
        return { label: humanizeReason(r.reason), percent: Math.floor(exact), remainder: exact % 1 };
    });

    let missing = 100 - rows.reduce((sum, r) => sum + r.percent, 0);
    [...rows].sort((a,b) => b.remainder - a.remainder).forEach(row => {
        if (missing > 0) {
            row.percent += 1;
            missing -= 1;
        }
    });
    return rows.map(({ label, percent }) => ({ label, percent})) as ReasonShare[];
}
