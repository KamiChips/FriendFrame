import { useQuery, useSuspenseQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router";

import { currentUserQuery, myCasesQuery } from "@/api/queries";
import { Icon } from "@/components/common/Icon";
import {
  BarChartCard,
  DonutChartCard,
  GuidanceCard,
  MetricCard,
  ReviewCasesCard,
} from "@/components/dashboard/DashboardCards";
import { Page } from "@/components/layout/Page";
import { Button } from "@/components/ui/button";
import { contentTypes } from "@/constants/content-types";
import { formatDate } from "@/lib/format";
import { adminMetricQuery, toDashboardMetrics, toReasonSlices, toWeeklyBars } from "@/services/admin/admin";
import type { Report, ReviewCase } from "@/types/moderation";

const MAX_CASES = 4;

const toReviewCase = (report: Report): ReviewCase => ({
  id: report.id,
  code: `FF-${report.id.slice(0, 8).toUpperCase()}`,
  reason: report.reason,
  contentType: contentTypes[report.contentType].label,
  handle: report.user.handle,
  timeAgo: report.timeAgo,
});

export default function DashboardPage() {
  const { data: currentUser } = useSuspenseQuery(currentUserQuery());
  const { data: m } = useSuspenseQuery(adminMetricQuery());
  const myCases = useQuery(myCasesQuery());
  const [today] = useState(() => formatDate(new Date()));

  const metrics = toDashboardMetrics(m);
  const weeklyReports = toWeeklyBars(m);
  const reasons = toReasonSlices(m);
  const cases = (myCases.data?.reports ?? []).slice(0, MAX_CASES).map(toReviewCase);

  return (
    <Page
      breadcrumb="Moderation / Dashboard"
      title="Dashboard"
      actions={
        <Button variant="default" asChild>
          <Link to="/reports">
            View report queue
            <Icon name="arrow-up-right" />
          </Link>
        </Button>
      }
      intro={`Hi, ${currentUser.name ?? currentUser.handle}. Here's the pulse of the community today, ${today}.`}
    >
      <div className="grid grid-cols-2 gap-4 xl:flex">
        {metrics.map((metric) => (
          <MetricCard key={metric.id} metric={metric} />
        ))}
      </div>

      <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[658fr_450fr]">
        <BarChartCard
          title="A better cared-for community"
          subtitle={`Resolved reports · last ${weeklyReports.length} weeks`}
          periodLabel="Weekly"
          bars={weeklyReports}
          summaryPrefix="This week"
          unit="reports"
        />
        <DonutChartCard title="What gets reported?" periodLabel="all time" reasons={reasons} />
        <ReviewCasesCard cases={cases} total={myCases.data?.total ?? cases.length} />
        <GuidanceCard />
      </div>
    </Page>
  );
}
