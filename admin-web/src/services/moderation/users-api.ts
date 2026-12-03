import { formatDate } from "@/lib/format";
import type {
  AccountStatus,
  ActiveSanction,
  HiddenContent,
  TimelineEvent,
  TimelineKind,
  UserAccount,
  UserProfile,
} from "@/types/moderation";

import { ApiError, type ApiClient } from "../api/client";
import { reportCode } from "./report-detail-api";
import { timeAgo } from "./reports-api";
import { initialsOf } from "./session";
import type { ModerationService } from "./types";

interface ApiSearchUser {
  id: string;
  username: string;
  full_name: string;
  avatar_url: string | null;
  account_status: AccountStatus;
  created_at: string;
  last_active_at: string;
  reports_received: number;
}

interface ApiSearchPage {
  users: ApiSearchUser[];
  has_more: boolean;
  total_accounts: number;
}

type ApiAction = "warn" | "suspend" | "ban" | "restore";

interface ApiTimelineEvent {
  id: string;
  action: ApiAction;
  created_at: string;
  moderator: { id: string; username: string | null };
  report_id: string | null;
  notes: string | null;
  suspend_until: string | null;
}

export interface ApiUserProfile {
  id: string;
  username: string;
  full_name: string;
  avatar_url: string | null;
  created_at: string;
  account_status: AccountStatus;
  suspended_until: string | null;
  active_sanction: ApiTimelineEvent | null;
  counts: {
    reports_received: number;
    reports_received_targets: number;
    reports_made: number;
    reports_made_dismissed: number;
    sanctions: number;
  };
  timeline: ApiTimelineEvent[];
}

export interface ApiHiddenItem {
  type: "post" | "fragment" | "comment" | "message";
  id: string;
  hidden_at: string;
  excerpt: string | null;
  media_url: string | null;
  account_owner: { username: string } | null;
  hidden_by: { id: string; username: string | null } | null;
  report_id: string | null;
}

const KIND: Record<ApiAction, TimelineKind> = {
  warn: "warning",
  suspend: "suspension",
  ban: "ban",
  restore: "restoration",
};

const DAY = 24 * 60 * 60 * 1000;

const handleOf = (username: string | null) => (username ? `@${username}` : "a former moderator");

const shortDate = (iso: string) => formatDate(new Date(iso)).split(" ").slice(0, 2).join(" ");

function dateTime(iso: string) {
  const date = new Date(iso);
  const time = `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
  return `${formatDate(date)} · ${time}`;
}

function titleOf(event: ApiTimelineEvent) {
  if (event.action === "suspend" && event.suspend_until) {
    const days = Math.max(
      1,
      Math.round((Date.parse(event.suspend_until) - Date.parse(event.created_at)) / DAY),
    );
    return `${days}-day suspension`;
  }
  return { warn: "Warning", suspend: "Suspension", ban: "Account banned", restore: "Restored" }[event.action];
}

function toTimelineEvent(event: ApiTimelineEvent): TimelineEvent {
  return {
    id: event.id,
    kind: KIND[event.action],
    title: titleOf(event),
    date: dateTime(event.created_at),
    moderator: handleOf(event.moderator.username),
    reportCode: event.report_id ? reportCode(event.report_id) : undefined,
    note: event.notes ?? undefined,
  };
}

function toActiveSanction(profile: ApiUserProfile): ActiveSanction | null {
  const sanction = profile.active_sanction;
  if (!sanction) return null;
  return {
    until: profile.suspended_until ? shortDate(profile.suspended_until) : undefined,
    appliedBy: handleOf(sanction.moderator.username),
    appliedAt: formatDate(new Date(sanction.created_at)),
    reportId: sanction.report_id ?? undefined,
    reportCode: sanction.report_id ? reportCode(sanction.report_id) : undefined,
  };
}

const plural = (count: number, singular: string, many: string) => `${count} ${count === 1 ? singular : many}`;

export function toUserAccount(user: ApiSearchUser, now = Date.now()): UserAccount {
  return {
    id: user.id,
    handle: `@${user.username}`,
    initials: initialsOf(user.full_name || user.username),
    avatarUrl: user.avatar_url,
    name: user.full_name,
    status: user.account_status,
    reportsReceived: user.reports_received,
    lastActivity: timeAgo(user.last_active_at, now),
  };
}

export function toHiddenContent(item: ApiHiddenItem): HiddenContent {
  return {
    id: item.id,
    contentType: item.type === "message" ? "chat_message" : item.type,
    reportId: item.report_id ?? undefined,
    reportCode: item.report_id ? reportCode(item.report_id) : undefined,
    profileOwnerHandle: item.account_owner ? `@${item.account_owner.username}` : null,
    hiddenAt: formatDate(new Date(item.hidden_at)),
    hiddenBy: item.hidden_by ? handleOf(item.hidden_by.username) : null,
    excerpt: item.excerpt,
    mediaUrl: item.media_url,
  };
}

export function toUserProfile(profile: ApiUserProfile, hidden: ApiHiddenItem[]): UserProfile {
  const { counts } = profile;
  return {
    id: profile.id,
    handle: `@${profile.username}`,
    initials: initialsOf(profile.full_name || profile.username),
    avatarUrl: profile.avatar_url,
    name: profile.full_name,
    memberSince: formatDate(new Date(profile.created_at)),
    status: profile.account_status,
    activeSanction: toActiveSanction(profile),
    counters: [
      {
        id: "received",
        value: counts.reports_received,
        label: "Reports received",
        caption: plural(counts.reports_received_targets, "different item", "different items"),
      },
      {
        id: "made",
        value: counts.reports_made,
        label: "Reports made",
        caption: `${counts.reports_made_dismissed} dismissed`,
      },
      {
        id: "sanctions",
        value: counts.sanctions,
        label: "Sanctions",
        caption: "Warnings, suspensions and bans",
      },
    ],
    timeline: profile.timeline.map(toTimelineEvent),
    hiddenContent: hidden.map(toHiddenContent),
  };
}

export type UsersApi = Pick<
  ModerationService,
  "getUsers" | "getUser" | "findUserIdByHandle" | "restoreAccount" | "restoreContent"
>;

export function createUsersApi(api: ApiClient): UsersApi {
  const hiddenTypes = new Map<string, ApiHiddenItem["type"]>();

  return {
    async getUsers(query) {
      const params = new URLSearchParams();
      const text = query.query?.trim() ?? "";
      if (text.length >= 2) params.set("q", text.slice(0, 50));
      if (query.status) params.set("status", query.status);
      const page = await api<ApiSearchPage>(`/admin/users?${params}`);
      const now = Date.now();
      return {
        users: page.users.map((user) => toUserAccount(user, now)),
        totalAccounts: page.total_accounts,
        hasMore: page.has_more,
      };
    },
    async getUser(userId) {
      const id = encodeURIComponent(userId);
      try {
        const [profile, hidden] = await Promise.all([
          api<ApiUserProfile>(`/admin/users/${id}`),
          api<{ items: ApiHiddenItem[] }>(`/admin/users/${id}/hidden-content?limit=50`),
        ]);
        hidden.items.forEach((item) => hiddenTypes.set(item.id, item.type));
        return toUserProfile(profile, hidden.items);
      } catch (error) {
        if (error instanceof ApiError && (error.status === 404 || error.status === 400)) return null;
        throw error;
      }
    },
    async findUserIdByHandle(handle) {
      const username = handle.replace(/^@/, "");
      if (username.length < 2 || username === "unknown") return null;
      const page = await api<ApiSearchPage>(
        `/admin/users?${new URLSearchParams({ q: username.slice(0, 50) })}`,
      );
      return page.users.find((user) => user.username.toLowerCase() === username.toLowerCase())?.id ?? null;
    },
    async restoreAccount(userId, notes) {
      await api(`/admin/users/${encodeURIComponent(userId)}/restore`, {
        method: "POST",
        body: { notes: notes.trim() },
      });
    },
    async restoreContent(_userId, contentId, notes) {
      const type = hiddenTypes.get(contentId);
      if (!type) throw new Error("UNKNOWN_HIDDEN_CONTENT");
      const trimmed = notes?.trim();
      await api(`/admin/content/${type}/${encodeURIComponent(contentId)}/restore`, {
        method: "POST",
        body: trimmed ? { notes: trimmed } : {},
      });
      hiddenTypes.delete(contentId);
    },
  };
}
