import { formatDate } from "@/lib/format";
import type { ContentType, Report, ReportStatus, UserRef } from "@/types/moderation";

import type { ApiClient } from "../api/client";
import { initialsOf } from "./session";
import type { ModerationService, ReportQuery } from "./types";

interface ApiUser {
  id: string;
  username: string;
  full_name: string;
  avatar_url: string | null;
}

export interface ApiQueueReport {
  report_id: string;
  target_type: "post" | "fragment" | "comment" | "message" | "profile";
  target_id: string;
  reason: string;
  status: "pending" | "in_review" | "resolved" | "dismissed";
  created_at: string;
  reporter: { username: string } | null;
  target_owner: ApiUser | null;
  target_report_count: number;
  assigned_to: { id: string; username: string } | null;
}

export interface ApiQueuePage {
  reports: ApiQueueReport[];
  next_cursor: string | null;
  total: number;
  open_count: number;
}

const STATUS_TO_API: Record<ReportStatus, string> = {
  pending: "pending",
  in_review: "in_review",
  resolved: "resolved,dismissed",
};

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export function timeAgo(isoDate: string, now = Date.now()) {
  const elapsed = Math.max(0, now - Date.parse(isoDate));
  if (elapsed < MINUTE) return "Just now";
  if (elapsed < HOUR) return `${Math.floor(elapsed / MINUTE)} min ago`;
  if (elapsed < DAY) return `${Math.floor(elapsed / HOUR)} h ago`;
  if (elapsed < 7 * DAY) return `${Math.floor(elapsed / DAY)} d ago`;
  return formatDate(new Date(isoDate));
}

export const reasonLabel = (reason: string) => reason.charAt(0).toUpperCase() + reason.slice(1);

const toContentType = (type: ApiQueueReport["target_type"]): ContentType =>
  type === "message" ? "chat_message" : type;

const toApiContentType = (type: ContentType) => (type === "chat_message" ? "message" : type);

function toUserRef(owner: ApiUser | null): UserRef {
  if (!owner) return { handle: "@unknown", initials: "?", avatarUrl: null };
  return {
    handle: `@${owner.username}`,
    initials: initialsOf(owner.full_name || owner.username),
    avatarUrl: owner.avatar_url,
  };
}

export function toReport(report: ApiQueueReport, now = Date.now()): Report {
  return {
    id: report.report_id,
    timeAgo: timeAgo(report.created_at, now),
    contentType: toContentType(report.target_type),
    reason: reasonLabel(report.reason),
    user: toUserRef(report.target_owner),
    reportCount: report.target_report_count,
    status: report.status === "dismissed" ? "resolved" : report.status,
    assignee: report.assigned_to ? `@${report.assigned_to.username}` : null,
  };
}

export function toQueueSearch(query: ReportQuery, cursor?: string | null) {
  const params = new URLSearchParams();
  if (query.status) params.set("status", STATUS_TO_API[query.status]);
  if (query.contentType) params.set("target_type", toApiContentType(query.contentType));
  if (query.reason) params.set("reason", query.reason.toLowerCase());
  if (query.assignedToMe) params.set("assigned_to", "me");
  if (cursor) params.set("cursor", cursor);
  return params;
}

export type ReportsApi = Pick<
  ModerationService,
  "getReports" | "getNewReports" | "markNewReportsSeen" | "getSectionCounts"
>;

export function createReportsApi(api: ApiClient): ReportsApi {
  return {
    async getReports(query, cursor) {
      const page = await api<ApiQueuePage>(`/admin/reports?${toQueueSearch(query, cursor)}`);
      const now = Date.now();
      return {
        reports: page.reports.map((report) => toReport(report, now)),
        total: page.total,
        openCount: page.open_count,
        dateLabel: formatDate(new Date(now)),
        nextCursor: page.next_cursor,
        newestAt: page.reports[0]?.created_at ?? new Date(now).toISOString(),
      };
    },
    async getNewReports(query, since) {
      if (!since) return [];
      const search = toQueueSearch(query);
      search.set("since", since);
      search.set("limit", "100");
      const page = await api<ApiQueuePage>(`/admin/reports?${search}`);
      return page.reports.map((report) => report.report_id);
    },
    async markNewReportsSeen() {},
    async getSectionCounts() {
      const page = await api<ApiQueuePage>("/admin/reports?status=pending,in_review&limit=1");
      return { reports: page.open_count };
    },
  };
}
