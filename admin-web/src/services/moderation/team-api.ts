import { contentTypes } from "@/constants/content-types";
import { formatDate } from "@/lib/format";
import type { AuditAction, AuditEntry, TeamMember, TeamRole } from "@/types/moderation";

import type { ApiClient } from "../api/client";
import { reportCode } from "./report-detail-api";
import { initialsOf } from "./session";
import type { ModerationService } from "./types";

type ApiAction =
  | "claim"
  | "view_evidence"
  | "dismiss"
  | "hide_content"
  | "warn"
  | "suspend"
  | "ban"
  | "restore"
  | "grant_role"
  | "revoke_role";

export interface ApiAuditEntry {
  id: string;
  action: ApiAction;
  created_at: string;
  moderator: { id: string; username: string | null };
  target: {
    type: "post" | "fragment" | "comment" | "message" | "profile";
    id: string;
    username: string | null;
  };
  report_id: string | null;
  notes: string | null;
  role: TeamRole | null;
  suspend_until: string | null;
}

export interface ApiAuditPage {
  entries: ApiAuditEntry[];
  next_cursor: string | null;
  total: number;
  range: { from: string | null; to: string | null };
}

export interface ApiTeamMember {
  user_id: string;
  username: string;
  full_name: string;
  avatar_url: string | null;
  role: TeamRole;
  granted_by: { username: string } | null;
  granted_at: string;
  is_self: boolean;
  is_last_admin: boolean;
}

const TO_PANEL: Record<ApiAction, AuditAction> = {
  claim: "took_case",
  view_evidence: "viewed_evidence",
  dismiss: "dismissed_report",
  hide_content: "hid_content",
  warn: "warned_author",
  suspend: "suspended_account",
  ban: "banned_account",
  restore: "restored_account",
  grant_role: "granted_role",
  revoke_role: "revoked_role",
};

const TO_API = Object.fromEntries(Object.entries(TO_PANEL).map(([api, panel]) => [panel, api])) as Record<
  AuditAction,
  ApiAction
>;

const DAY = 24 * 60 * 60 * 1000;
const handle = (username: string | null) => (username ? `@${username}` : "a deleted account");
const pad = (value: number) => String(value).padStart(2, "0");

function describeTarget(target: ApiAuditEntry["target"]) {
  if (target.type === "profile") return handle(target.username);
  const label = contentTypes[target.type === "message" ? "chat_message" : target.type].label;
  return target.username ? `${label} by @${target.username}` : label;
}

function notesFor(entry: ApiAuditEntry) {
  const parts: string[] = [];
  if (entry.role) parts.push(entry.role === "admin" ? "Admin" : "Moderator");
  if (entry.action === "suspend" && entry.suspend_until) {
    const days = Math.max(
      1,
      Math.round((Date.parse(entry.suspend_until) - Date.parse(entry.created_at)) / DAY),
    );
    parts.push(`${days} ${days === 1 ? "day" : "days"}`);
  }
  if (entry.notes) parts.push(entry.notes);
  return parts.join(" · ");
}

export function toAuditEntry(entry: ApiAuditEntry): AuditEntry {
  const date = new Date(entry.created_at);
  const [day, month, year] = formatDate(date).split(" ");
  return {
    id: entry.id,
    date: `${day} ${month} · ${pad(date.getHours())}:${pad(date.getMinutes())}`,
    year: year ?? "",
    moderator: handle(entry.moderator.username),
    action: TO_PANEL[entry.action],
    target: describeTarget(entry.target),
    report: entry.report_id ? { id: entry.report_id, code: reportCode(entry.report_id) } : null,
    notes: notesFor(entry),
  };
}

export function rangeLabel(range: ApiAuditPage["range"]) {
  if (!range.from || !range.to) return "No actions yet";
  const from = formatDate(new Date(range.from));
  const to = formatDate(new Date(range.to));
  return from === to ? from : `${from} – ${to}`;
}

export function toTeamMember(member: ApiTeamMember): TeamMember {
  return {
    id: member.user_id,
    name: member.full_name || member.username,
    handle: `@${member.username}`,
    initials: initialsOf(member.full_name || member.username),
    avatarUrl: member.avatar_url,
    role: member.role,
    grantedBy: member.granted_by ? `@${member.granted_by.username}` : null,
    joinedAt: formatDate(new Date(member.granted_at)),
    isCurrentUser: member.is_self,
    isLastAdmin: member.is_last_admin,
  };
}

const startOfDay = (date: string) => new Date(`${date}T00:00:00`).toISOString();
const startOfNextDay = (date: string) => new Date(new Date(`${date}T00:00:00`).getTime() + DAY).toISOString();

export type TeamApi = Pick<ModerationService, "getAuditLog" | "getTeam" | "addMember" | "removeRole">;

export function createTeamApi(api: ApiClient): TeamApi {
  const fetchTeam = () => api<{ members: ApiTeamMember[] }>("/admin/roles");

  return {
    async getAuditLog(query, cursor) {
      const params = new URLSearchParams();
      if (query.moderator) {
        const username = query.moderator.replace(/^@/, "");
        const member = (await fetchTeam()).members.find((candidate) => candidate.username === username);
        if (!member) return { entries: [], total: 0, dateRangeLabel: "No actions yet", nextCursor: null };
        params.set("moderator_id", member.user_id);
      }
      if (query.action) params.set("action", TO_API[query.action]);
      if (query.from) params.set("from", startOfDay(query.from));
      if (query.to) params.set("to", startOfNextDay(query.to));
      if (cursor) params.set("cursor", cursor);

      const page = await api<ApiAuditPage>(`/admin/audit?${params}`);
      return {
        entries: page.entries.map(toAuditEntry),
        total: page.total,
        dateRangeLabel: rangeLabel(page.range),
        nextCursor: page.next_cursor,
      };
    },
    async getTeam() {
      const team = await fetchTeam();
      return { members: team.members.map(toTeamMember), lastUpdated: formatDate(new Date()) };
    },
    async addMember(userId, role) {
      await api("/admin/roles", { method: "POST", body: { user_id: userId, role } });
    },
    async removeRole(memberId) {
      await api(`/admin/roles/${encodeURIComponent(memberId)}`, { method: "DELETE" });
    },
  };
}
