import { screen, waitFor, within } from "@testing-library/react";
import { afterEach, vi } from "vitest";

import { ApiError } from "@/services/api/client";
import { moderation } from "@/services/moderation";
import { renderApp } from "@/test/render-app";
import type { ContentType, RelatedReport, ReportDetail } from "@/types/moderation";

afterEach(() => {
  vi.restoreAllMocks();
});

const ID = "0f9c2b4e-1111-4222-8333-444455556666";

function myCase(contentType: ContentType = "post", relatedReports: RelatedReport[] = []): ReportDetail {
  return {
    id: ID,
    code: "FF-0F9C2B4E",
    reason: "Spam",
    contentType,
    reportedAt: "2 Dec 2026 · 10:45",
    status: "in_review",
    assignee: "@admin",
    reporterHandle: "@maria.lopez",
    statement: "Spam",
    authorHistory: [],
    relatedReports,
    content: {
      author: { handle: "@carlos_dev", initials: "C", avatarUrl: null },
      profileOwnerHandle: null,
      isVisible: true,
      postedAt: "1 Dec 2026 · 09:00",
      text: "texto",
      mediaUrl: null,
      isSensitive: false,
      isRevealed: false,
      evidenceStatus: "available",
    },
  };
}

const pending = (id: string): RelatedReport => ({ id, code: id, reporterHandle: "@x", status: "pending" });

async function openCase(detail: ReportDetail) {
  vi.spyOn(moderation, "getReport").mockResolvedValue(detail);
  const view = renderApp(`/reports/${ID}`);
  await screen.findByRole("heading", { name: "Resolve report" });
  return view;
}

describe("formulario de acciones", () => {
  test("un reporte de perfil o de mensaje no ofrece ocultar contenido", async () => {
    const first = await openCase(myCase("profile"));
    expect(screen.queryByRole("radio", { name: "Hide content" })).not.toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Ban author" })).toBeInTheDocument();
    first.unmount();

    const second = await openCase(myCase("chat_message"));
    expect(screen.queryByRole("radio", { name: "Hide content" })).not.toBeInTheDocument();
    second.unmount();

    await openCase(myCase("post"));
    expect(screen.getByRole("radio", { name: "Hide content" })).toBeInTheDocument();
  });

  test("ban sin notas suficientes deja el botón deshabilitado", async () => {
    const { user } = await openCase(myCase());
    await user.click(screen.getByRole("radio", { name: "Ban author" }));
    const submit = screen.getByRole("button", { name: "Continue with ban" });
    expect(submit).toBeDisabled();

    await user.type(screen.getByLabelText(/Internal notes/), "corto");
    expect(submit).toBeDisabled();
    expect(await screen.findByText("Write at least 10 characters")).toBeInTheDocument();

    await user.type(screen.getByLabelText(/Internal notes/), " pero ya suficiente");
    await waitFor(() => expect(submit).toBeEnabled());
  });

  test("confirmar suspender 3 días envía suspensionDays = 3", async () => {
    const resolve = vi.spyOn(moderation, "resolveReport").mockResolvedValue({ closedCount: 1 });
    const { user } = await openCase(myCase());

    await user.click(screen.getByRole("radio", { name: "Suspend author" }));
    await user.click(screen.getByRole("button", { name: "3 days" }));
    await user.click(screen.getByRole("button", { name: "Apply suspension" }));
    const dialog = await screen.findByRole("dialog", { name: "Confirm suspension" });
    expect(within(dialog).getByText(/@carlos_dev/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Suspend" }));

    await waitFor(() =>
      expect(resolve).toHaveBeenCalledWith(
        ID,
        expect.objectContaining({ action: "suspend", suspensionDays: 3 }),
      ),
    );
  });

  test("cancelar el modal no envía nada", async () => {
    const resolve = vi.spyOn(moderation, "resolveReport");
    const { user } = await openCase(myCase());

    await user.click(screen.getByRole("radio", { name: "Suspend author" }));
    await user.click(screen.getByRole("button", { name: "7 days" }));
    await user.click(screen.getByRole("button", { name: "Apply suspension" }));
    const dialog = await screen.findByRole("dialog", { name: "Confirm suspension" });
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(resolve).not.toHaveBeenCalled();
  });

  test("si el backend rechaza la acción se explica el motivo", async () => {
    vi.spyOn(moderation, "resolveReport").mockRejectedValue(new ApiError(403, "CANNOT_SANCTION_MODERATOR"));
    const { user } = await openCase(myCase());

    await user.click(screen.getByRole("radio", { name: "Warn author" }));
    await user.click(screen.getByRole("button", { name: "Send warning" }));
    expect(await screen.findByText("Only an admin can sanction a moderator")).toBeInTheDocument();
  });
});

describe("aviso de cierre de reportes relacionados", () => {
  test("con 2 pendientes relacionados el aviso dice N = 2, también en el modal", async () => {
    const { user } = await openCase(
      myCase("post", [pending("a"), pending("b"), { ...pending("c"), status: "resolved" }]),
    );
    expect(
      screen.getByText("The other 2 pending reports for this content will also be closed"),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("radio", { name: "Suspend author" }));
    await user.click(screen.getByRole("button", { name: "1 day" }));
    await user.click(screen.getByRole("button", { name: "Apply suspension" }));
    const dialog = await screen.findByRole("dialog", { name: "Confirm suspension" });
    expect(within(dialog).getByText(/The other 2 pending reports/)).toBeInTheDocument();
  });

  test("sin relacionados pendientes no aparece", async () => {
    await openCase(myCase("post", [{ ...pending("c"), status: "resolved" }]));
    expect(screen.queryByText(/pending report.* will also be closed/)).not.toBeInTheDocument();
  });
});
