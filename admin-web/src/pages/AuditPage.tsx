import { keepPreviousData, useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router";

import { auditQuery, teamQuery } from "@/api/queries";
import { Chip } from "@/components/common/Chip";
import { type Column, DataTable } from "@/components/common/DataTable";
import { Spinner, StatePanel } from "@/components/common/Feedback";
import { FilterSelect } from "@/components/common/FilterSelect";
import { Icon } from "@/components/common/Icon";
import { Page } from "@/components/layout/Page";
import { Button } from "@/components/ui/button";
import { ALL, auditActionOptions, fromOption } from "@/constants/filters";
import { auditActions } from "@/constants/team";
import { type AuditSearch, auditSearchSchema, parseSearch, toSearch } from "@/schemas/search";
import type { AuditEntry } from "@/types/moderation";

const columns: Column<AuditEntry>[] = [
  {
    key: "date",
    header: "Date ↓",
    width: 110,
    render: (entry) => (
      <span className="flex flex-col text-[13px] leading-4 text-muted-foreground">
        <span>{entry.date}</span>
        <span>{entry.year}</span>
      </span>
    ),
  },
  {
    key: "moderator",
    header: "Moderator",
    width: 140,
    render: (entry) => <b className="text-sm">{entry.moderator}</b>,
  },
  {
    key: "action",
    header: "Action",
    width: 170,
    render: (entry) => <Chip {...auditActions[entry.action]} />,
  },
  {
    key: "target",
    header: "Target",
    width: 170,
    render: (entry) => <span className="text-sm">{entry.target}</span>,
  },
  {
    key: "report",
    header: "Related report",
    width: 140,
    // no toda accion nace de un reporte, como otorgar un rol
    render: (entry) =>
      entry.report ? (
        <Link to={`/reports/${entry.report.id}`} className="text-sm text-link hover:underline">
          {entry.report.code} ↗
        </Link>
      ) : (
        <span className="text-sm text-link">—</span>
      ),
  },
  {
    key: "notes",
    header: "Notes",
    render: (entry) => <span className="text-sm whitespace-normal text-muted-foreground">{entry.notes}</span>,
  },
];

export default function AuditPage() {
  const [params, setParams] = useSearchParams();
  const search = parseSearch(auditSearchSchema, params);
  const audit = useInfiniteQuery({ ...auditQuery(search), placeholderData: keepPreviousData });
  const firstPage = audit.data?.pages[0];
  const entries = audit.data?.pages.flatMap((page) => page.entries) ?? [];
  // las opciones de moderador salen del equipo actual
  const { data: team } = useQuery(teamQuery());
  const moderatorOptions = [
    { label: "All", value: ALL },
    ...(team?.members ?? []).map((member) => ({ label: member.handle, value: member.handle })),
  ];
  const update = (changes: Partial<AuditSearch>) => setParams(toSearch({ ...search, ...changes }));

  return (
    <Page
      breadcrumb="Moderation / Audit log"
      title="Audit log"
      actions={<Chip label="Admin only" variant="accent" size="header" />}
      intro="Every decision leaves context. A record of the moderation team's actions."
    >
      <div className="flex flex-wrap items-center gap-3">
        <FilterSelect
          label="Moderator"
          width={215}
          value={search.moderator ?? ALL}
          options={moderatorOptions}
          onChange={(value) => update({ moderator: fromOption(value) })}
        />
        <FilterSelect
          label="Action"
          width={230}
          value={search.action ?? ALL}
          options={auditActionOptions}
          onChange={(value) => update({ action: fromOption(value) as AuditSearch["action"] })}
        />
        <label className="flex h-11 items-center gap-2 rounded-xl border border-line bg-surface px-3.5 text-[15px]">
          From
          <input
            type="date"
            aria-label="From"
            className="bg-transparent outline-none"
            value={search.from ?? ""}
            max={search.to}
            onChange={(event) => update({ from: event.target.value || undefined })}
          />
        </label>
        <label className="flex h-11 items-center gap-2 rounded-xl border border-line bg-surface px-3.5 text-[15px]">
          To
          <input
            type="date"
            aria-label="To"
            className="bg-transparent outline-none"
            value={search.to ?? ""}
            min={search.from}
            onChange={(event) => update({ to: event.target.value || undefined })}
          />
        </label>
        <button type="button" className="text-sm text-link hover:underline" onClick={() => setParams("")}>
          Clear filters
        </button>
        <span className="flex-1" />
        <Icon name="lock-keyhole" className="text-faint" />
        <span className="text-[13px] text-muted-foreground">Read-only log</span>
      </div>

      {audit.isPending ? (
        <Spinner className="min-h-[200px]" />
      ) : audit.isError ? (
        <StatePanel
          title="We couldn't load the audit log"
          description="Check your connection and try again."
          actionLabel="Retry"
          onAction={() => void audit.refetch()}
        />
      ) : (
        <>
          <DataTable
            label="Moderation audit log"
            columns={columns}
            rows={entries}
            getRowKey={(entry) => entry.id}
            rowHeight={64}
            density="regular"
            footer={
              <p className="flex h-[58px] items-center px-5 text-[13px] text-muted-foreground">
                {entries.length} of {firstPage?.total ?? entries.length} actions · {firstPage?.dateRangeLabel}{" "}
                · Local time
              </p>
            }
          />
          {audit.hasNextPage && (
            <Button
              variant="outline"
              className="self-center"
              disabled={audit.isFetchingNextPage}
              onClick={() => void audit.fetchNextPage()}
            >
              {audit.isFetchingNextPage ? "Loading…" : "Load more"}
            </Button>
          )}
        </>
      )}

      <p className="flex items-center gap-2 text-[13px] text-muted-foreground">
        <Icon name="shield-check" size={17} />
        The audit log records who acted, when and why. It doesn't include sensitive personal data.
      </p>
    </Page>
  );
}
