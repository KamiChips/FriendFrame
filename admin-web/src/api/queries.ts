import { infiniteQueryOptions, QueryClient, queryOptions } from "@tanstack/react-query";

import { type AuditQuery, moderation, type ReportQuery, type UserQuery } from "@/services/moderation";
import { ApiError } from "@/services/api/client";

// cada cuanto se revisa si hay reportes nuevos mientras la cola esta abierta
export const QUEUE_POLL_MS = 30_000;

const isClientError = (error: unknown) => error instanceof ApiError && error.status < 500;

export const throwOnForbidden = (error: unknown) => error instanceof ApiError && error.status === 403;

export function createQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        // los datos se consideran frescos 30 s: navegar de ida y vuelta no repite peticiones
        staleTime: 30_000,
        retry: (failureCount, error) => !isClientError(error) && failureCount < 1,
        throwOnError: throwOnForbidden,
        refetchOnWindowFocus: true,
      },
      mutations: { retry: 0 },
    },
  });
}

// llaves jerarquicas: invalidar ["moderation"] refresca todo lo que viene del servicio
export const keys = {
  all: ["moderation"] as const,
  session: () => [...keys.all, "session"] as const,
  sectionCounts: () => [...keys.all, "section-counts"] as const,
  reports: (query: ReportQuery) => [...keys.all, "reports", query] as const,
  report: (id: string) => [...keys.all, "report", id] as const,
  users: (query: UserQuery) => [...keys.all, "users", query] as const,
  user: (id: string) => [...keys.all, "user", id] as const,
  audit: (query: AuditQuery) => [...keys.all, "audit", query] as const,
  team: () => [...keys.all, "team"] as const,
};

export const currentUserQuery = () =>
  queryOptions({ queryKey: keys.session(), queryFn: () => moderation.getCurrentUser(), staleTime: Infinity });

export const sectionCountsQuery = () =>
  queryOptions({
    queryKey: keys.sectionCounts(),
    queryFn: () => moderation.getSectionCounts(),
    refetchInterval: QUEUE_POLL_MS,
  });

export const myCasesQuery = () =>
  queryOptions({
    queryKey: [...keys.all, "my-cases"] as const,
    queryFn: () => moderation.getReports({ status: "in_review", assignedToMe: true }),
  });

export const reportsQuery = (query: ReportQuery) =>
  infiniteQueryOptions({
    queryKey: keys.reports(query),
    queryFn: ({ pageParam }) => moderation.getReports(query, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
  });

const MAX_POLL_MS = 5 * 60_000;
const pollFailures = new Map<string, number>();

export const pollDelay = (failures: number) => Math.min(QUEUE_POLL_MS * 2 ** failures, MAX_POLL_MS);

export const newReportsQuery = (query: ReportQuery, since: string | null) => {
  const queryKey = [...keys.all, "new-reports", query, since] as const;
  const id = JSON.stringify(queryKey);
  return queryOptions({
    queryKey,
    queryFn: async () => {
      try {
        const ids = await moderation.getNewReports(query, since);
        pollFailures.delete(id);
        return ids;
      } catch (error) {
        pollFailures.set(id, (pollFailures.get(id) ?? 0) + 1);
        throw error;
      }
    },
    refetchInterval: () => pollDelay(pollFailures.get(id) ?? 0),
    refetchIntervalInBackground: false,
    retry: false,
    throwOnError: false,
  });
};

export const reportQuery = (id: string) =>
  queryOptions({ queryKey: keys.report(id), queryFn: () => moderation.getReport(id) });

export const usersQuery = (query: UserQuery) =>
  queryOptions({ queryKey: keys.users(query), queryFn: () => moderation.getUsers(query) });

export const userQuery = (id: string) =>
  queryOptions({ queryKey: keys.user(id), queryFn: () => moderation.getUser(id) });

export const auditQuery = (query: AuditQuery) =>
  infiniteQueryOptions({
    queryKey: keys.audit(query),
    queryFn: ({ pageParam }) => moderation.getAuditLog(query, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
  });

export const teamQuery = () => queryOptions({ queryKey: keys.team(), queryFn: () => moderation.getTeam() });

// id de una cuenta a partir de su @handle, para enlazar a su perfil
export const userIdByHandleQuery = (handle: string) =>
  queryOptions({
    queryKey: [...keys.all, "user-id", handle] as const,
    queryFn: () => moderation.findUserIdByHandle(handle),
    staleTime: Infinity,
  });
