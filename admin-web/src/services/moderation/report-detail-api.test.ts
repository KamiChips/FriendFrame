import { vi } from "vitest";

import { ApiError, type ApiClient } from "../api/client";
import { type ApiReportDetail, createReportDetailApi, reportCode, toReportDetail } from "./report-detail-api";
import { CaseTakenError } from "./types";

const ID = "0f9c2b4e-1111-4222-8333-444455556666";

const detail: ApiReportDetail = {
  report_id: ID,
  target_type: "post",
  target_id: "p-1",
  reason: "hate speech",
  details: "Insultos repetidos",
  status: "dismissed",
  created_at: "2026-12-02T10:45:00Z",
  resolved_at: null,
  reporter: { id: "r", username: "maria.lopez" },
  assigned_to: null,
  author: { id: "a", username: "carlos_dev", avatar_url: null },
  account_owner: { id: "o", username: "ana.rmz", avatar_url: null },
  content: { state: "visible", posted_at: "2026-12-01T09:00:00Z", text: "texto" },
  evidence: {
    captured_at: "2026-12-02T10:45:01Z",
    media_url: "https://blob/m.jpg?sp=r",
    media_type: "image",
    expires_at: "2026-12-02T11:00:00Z",
  },
  related_reports: [
    { report_id: "a1b2c3d4-0000", status: "pending", created_at: "2026-12-02T09:00:00Z", reporter: null },
  ],
  author_sanctions: [
    {
      action: "suspend",
      notes: null,
      suspend_until: "2026-11-05T00:00:00Z",
      created_at: "2026-11-02T00:00:00Z",
    },
    { action: "warn", notes: "Spam", suspend_until: null, created_at: "2026-11-01T00:00:00Z" },
  ],
};

describe("adaptador del detalle", () => {
  test("convierte la respuesta al modelo del panel", () => {
    const report = toReportDetail(detail, false);
    expect(report).toMatchObject({
      id: ID,
      code: "FF-0F9C2B4E",
      reason: "Hate speech",
      status: "resolved",
      assignee: null,
      reporterHandle: "@maria.lopez",
      statement: "Insultos repetidos",
    });
    expect(report.content).toMatchObject({
      author: { handle: "@carlos_dev" },
      profileOwnerHandle: "@ana.rmz",
      text: "texto",
      mediaUrl: "https://blob/m.jpg?sp=r",
      mediaType: "image",
      isSensitive: true,
      isRevealed: false,
      evidenceStatus: "available",
    });
    expect(report.authorHistory.map(({ kind, detail }) => ({ kind, detail }))).toEqual([
      { kind: "suspension", detail: "3 days" },
      { kind: "warning", detail: "Spam" },
    ]);
    expect(report.relatedReports[0]).toMatchObject({
      reporterHandle: "a deleted account",
      status: "pending",
    });
  });

  test("comentario sin dueño de perfil y contenido borrado", () => {
    const report = toReportDetail(
      {
        ...detail,
        target_type: "message",
        account_owner: null,
        evidence: null,
        content: { state: "deleted", posted_at: null, text: "hola" },
      },
      false,
    );
    expect(report.contentType).toBe("chat_message");
    expect(report.content.profileOwnerHandle).toBeNull();
    expect(report.content.evidenceStatus).toBe("deleted");
    expect(report.content.isSensitive).toBe(false);
  });

  test("un id inexistente devuelve null y revelar se recuerda", async () => {
    const api = vi.fn(async (path: string) => {
      if (path.includes("missing")) throw new ApiError(404, "NOT_FOUND");
      return detail;
    }) as unknown as ApiClient;
    const service = createReportDetailApi(api);

    await expect(service.getReport("missing")).resolves.toBeNull();
    expect((await service.getReport(ID))?.content.isRevealed).toBe(false);
    await service.revealEvidence(ID);
    expect((await service.getReport(ID))?.content.isRevealed).toBe(true);
  });

  test("tomar un caso de otro lanza CaseTakenError con su handle", async () => {
    const api = vi.fn(async () => {
      throw new ApiError(409, "ALREADY_CLAIMED", { assigned_to: { id: "b", username: "mod_b" } });
    }) as unknown as ApiClient;

    const error = await createReportDetailApi(api)
      .takeCase(ID)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(CaseTakenError);
    expect((error as CaseTakenError).assignee).toBe("@mod_b");
  });

  test("el código corto sale del id", () => {
    expect(reportCode("abcdef12-3456")).toBe("FF-ABCDEF12");
  });

  test("resolveReport envía la acción con suspend_days y sin notas vacías", async () => {
    const api = vi.fn(async () => ({ report_id: ID, status: "resolved", closed_count: 3 }));
    const service = createReportDetailApi(api as unknown as ApiClient);

    await expect(
      service.resolveReport(ID, { action: "suspend", suspensionDays: 3, notes: "  " }),
    ).resolves.toEqual({ closedCount: 3 });
    expect(api).toHaveBeenCalledWith(`/admin/reports/${ID}/actions`, {
      method: "POST",
      body: { action: "suspend", suspend_days: 3 },
    });

    await service.resolveReport(ID, { action: "ban", notes: " Acoso repetido " });
    expect(api).toHaveBeenLastCalledWith(`/admin/reports/${ID}/actions`, {
      method: "POST",
      body: { action: "ban", notes: "Acoso repetido" },
    });
  });
});
