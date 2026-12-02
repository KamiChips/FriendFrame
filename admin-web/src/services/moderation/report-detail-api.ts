import { formatDate } from "@/lib/format";
import type { ReportDetail, Sanction, SanctionKind, UserRef } from "@/types/moderation";

import { ApiError, type ApiClient } from "../api/client";
import { reasonLabel } from "./reports-api";
import { initialsOf } from "./session";
import { CaseTakenError, type ModerationService } from "./types";

interface ApiPerson {
  id: string;
  username: string;
  avatar_url: string | null;
}

type ApiStatus = "pending" | "in_review" | "resolved" | "dismissed";

export interface ApiReportDetail {
  report_id: string;
  target_type: "post" | "fragment" | "comment" | "message" | "profile";
  target_id: string;
  reason: string;
  details: string | null;
  status: ApiStatus;
  created_at: string;
  resolved_at: string | null;
  reporter: { id: string; username: string } | null;
  assigned_to: { id: string; username: string } | null;
  author: ApiPerson | null;
  account_owner: ApiPerson | null;
  content: { state: "visible" | "hidden" | "deleted"; posted_at: string | null; text: string | null };
  evidence: {
    captured_at: string;
    media_url: string | null;
    media_type: "image" | "video";
    expires_at: string;
  } | null;
  related_reports: {
    report_id: string;
    status: ApiStatus;
    created_at: string;
    reporter: { username: string } | null;
  }[];
  author_sanctions: {
    action: "warn" | "suspend" | "ban";
    notes: string | null;
    suspend_until: string | null;
    created_at: string;
  }[];
}

const SANCTION_KIND: Record<ApiReportDetail["author_sanctions"][number]["action"], SanctionKind> = {
  warn: "warning",
  suspend: "suspension",
  ban: "ban",
};

const DAY = 24 * 60 * 60 * 1000;

export const reportCode = (reportId: string) => `FF-${reportId.slice(0, 8).toUpperCase()}`;

const handleOf = (user: { username: string } | null) => (user ? `@${user.username}` : "a deleted account");

const statusOf = (status: ApiStatus) => (status === "dismissed" ? "resolved" : status);

function dateTime(iso: string | null) {
  if (!iso) return "Unknown date";
  const date = new Date(iso);
  const time = `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
  return `${formatDate(date)} · ${time}`;
}

function toPerson(person: ApiPerson | null): UserRef {
  if (!person) return { handle: "@unknown", initials: "?", avatarUrl: null };
  return {
    handle: `@${person.username}`,
    initials: initialsOf(person.username),
    avatarUrl: person.avatar_url,
  };
}

function toSanction(sanction: ApiReportDetail["author_sanctions"][number], index: number): Sanction {
  const days =
    sanction.suspend_until &&
    Math.max(1, Math.round((Date.parse(sanction.suspend_until) - Date.parse(sanction.created_at)) / DAY));
  return {
    id: `${sanction.created_at}-${index}`,
    kind: SANCTION_KIND[sanction.action],
    detail: days ? `${days} ${days === 1 ? "day" : "days"}` : (sanction.notes ?? ""),
    date: formatDate(new Date(sanction.created_at)),
  };
}

export function toReportDetail(report: ApiReportDetail, revealed: boolean): ReportDetail {
  const author = toPerson(report.author);
  const mediaUrl = report.evidence?.media_url ?? null;
  return {
    id: report.report_id,
    code: reportCode(report.report_id),
    reason: reasonLabel(report.reason),
    contentType: report.target_type === "message" ? "chat_message" : report.target_type,
    reportedAt: dateTime(report.created_at),
    status: statusOf(report.status),
    assignee: report.assigned_to ? `@${report.assigned_to.username}` : null,
    content: {
      author,
      profileOwnerHandle: report.account_owner ? `@${report.account_owner.username}` : null,
      isVisible: report.content.state === "visible",
      postedAt: dateTime(report.content.posted_at),
      text: report.content.text,
      mediaUrl,
      mediaType: report.evidence?.media_type ?? "image",
      evidenceExpiresAt: report.evidence?.expires_at ?? null,
      isSensitive: Boolean(mediaUrl),
      isRevealed: revealed,
      evidenceStatus: report.content.state === "deleted" ? "deleted" : "available",
    },
    reporterHandle: handleOf(report.reporter),
    statement: report.details ?? "",
    authorHistory: report.author_sanctions.map(toSanction),
    relatedReports: report.related_reports.map((related) => ({
      id: related.report_id,
      code: reportCode(related.report_id),
      reporterHandle: handleOf(related.reporter),
      status: statusOf(related.status),
    })),
  };
}

export type ReportDetailApi = Pick<
  ModerationService,
  "getReport" | "takeCase" | "revealEvidence" | "resolveReport"
>;

export function createReportDetailApi(api: ApiClient): ReportDetailApi {
  const revealed = new Set<string>();

  return {
    async getReport(reportId) {
      try {
        const report = await api<ApiReportDetail>(`/admin/reports/${encodeURIComponent(reportId)}`);
        return toReportDetail(report, revealed.has(report.report_id));
      } catch (error) {
        if (error instanceof ApiError && (error.status === 404 || error.status === 400)) return null;
        throw error;
      }
    },
    async takeCase(reportId) {
      try {
        await api(`/admin/reports/${encodeURIComponent(reportId)}/claim`, { method: "POST" });
      } catch (error) {
        if (error instanceof ApiError && error.status === 409) {
          const assignee = (error.body as { assigned_to?: { username?: string } | null } | null)?.assigned_to;
          throw new CaseTakenError(assignee?.username ? `@${assignee.username}` : null);
        }
        throw error;
      }
    },
    async revealEvidence(reportId) {
      revealed.add(reportId);
    },
    async resolveReport(reportId, resolution) {
      const notes = resolution.notes.trim();
      const result = await api<{ closed_count: number }>(
        `/admin/reports/${encodeURIComponent(reportId)}/actions`,
        {
          method: "POST",
          body: {
            action: resolution.action,
            ...(notes ? { notes } : {}),
            ...(resolution.action === "suspend" ? { suspend_days: resolution.suspensionDays } : {}),
          },
        },
      );
      return { closedCount: result.closed_count };
    },
  };
}
