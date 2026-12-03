import { useSuspenseQuery } from "@tanstack/react-query";
import { Outlet } from "react-router";

import { currentUserQuery } from "@/api/queries";
import { hasRole } from "@/lib/roles";
import { ErrorPage } from "@/pages/ErrorPages";
import type { TeamRole } from "@/types/moderation";

export function RequireRole({ minimum }: { minimum: TeamRole }) {
  const { data: currentUser } = useSuspenseQuery(currentUserQuery());
  if (!hasRole(currentUser.role, minimum)) return <ErrorPage kind="forbidden" />;
  return <Outlet />;
}
