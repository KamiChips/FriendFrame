import { screen, within } from "@testing-library/react";
import { afterEach, vi } from "vitest";

import { CaseTakenError, moderation } from "@/services/moderation";
import { renderApp } from "@/test/render-app";
import type { ReportDetail } from "@/types/moderation";

afterEach(() => {
  vi.restoreAllMocks();
});

const ID = "0f9c2b4e-1111-4222-8333-444455556666";
const later = () => new Date(Date.now() + 10 * 60_000).toISOString();

function detail(
  overrides: Partial<ReportDetail> = {},
  content: Partial<ReportDetail["content"]> = {},
): ReportDetail {
  return {
    id: ID,
    code: "FF-0F9C2B4E",
    reason: "Explicit content",
    contentType: "post",
    reportedAt: "2 Dec 2026 · 10:45",
    status: "pending",
    assignee: null,
    reporterHandle: "@maria.lopez",
    statement: "No debería estar aquí",
    authorHistory: [],
    relatedReports: [],
    ...overrides,
    content: {
      author: { handle: "@carlos_dev", initials: "C", avatarUrl: null },
      profileOwnerHandle: "@ana.rmz",
      isVisible: true,
      postedAt: "1 Dec 2026 · 09:00",
      text: null,
      mediaUrl: "https://blob.test/m.jpg?sp=r&sig=x",
      mediaType: "image",
      evidenceExpiresAt: later(),
      isSensitive: true,
      isRevealed: false,
      evidenceStatus: "available",
      ...content,
    },
  };
}

describe("detalle del reporte", () => {
  test("la foto aparece velada y se ve tras hacer clic en revelar", async () => {
    let revealed = false;
    vi.spyOn(moderation, "getReport").mockImplementation(async () => detail({}, { isRevealed: revealed }));
    const reveal = vi.spyOn(moderation, "revealEvidence").mockImplementation(async () => {
      revealed = true;
    });
    const { user } = renderApp(`/reports/${ID}`);

    const image = await screen.findByAltText("Reported evidence");
    expect(image).toHaveStyle({ filter: "blur(10px)" });

    await user.click(screen.getByRole("button", { name: /click to reveal/ }));
    expect(reveal).toHaveBeenCalledWith(ID);
    expect(await screen.findByText("Evidence revealed")).toBeInTheDocument();
    expect(screen.getByAltText("Reported evidence")).not.toHaveStyle({ filter: "blur(10px)" });
  });

  test("post borrado por el autor: aviso y la evidencia sigue visible", async () => {
    vi.spyOn(moderation, "getReport").mockResolvedValue(
      detail({}, { evidenceStatus: "deleted", isVisible: false, text: "Texto guardado" }),
    );
    renderApp(`/reports/${ID}`);

    expect(await screen.findByText(/The original was deleted by the author/)).toBeInTheDocument();
    expect(screen.getByText("Texto guardado")).toBeInTheDocument();
    expect(screen.getByAltText("Reported evidence")).toBeInTheDocument();
  });

  test("tomar un caso que ya tomó otro avisa quién lo tiene", async () => {
    vi.spyOn(moderation, "getReport").mockResolvedValue(detail());
    vi.spyOn(moderation, "takeCase").mockRejectedValue(new CaseTakenError("@mod_b"));
    const { user } = renderApp(`/reports/${ID}`);

    await user.click(await screen.findByRole("button", { name: /Take case/ }));
    expect(await screen.findByText("Already taken by @mod_b")).toBeInTheDocument();
  });

  test("autor y dueño del perfil (F3-22)", async () => {
    const getReport = vi.spyOn(moderation, "getReport").mockResolvedValue(detail());
    const first = renderApp(`/reports/${ID}`);
    expect(await screen.findByText("on @ana.rmz's profile")).toBeInTheDocument();
    expect(screen.getByText(/Author ≠ profile owner/)).toBeInTheDocument();
    first.unmount();

    getReport.mockResolvedValue(detail({}, { profileOwnerHandle: "@carlos_dev" }));
    const second = renderApp(`/reports/${ID}`);
    expect(await screen.findByText("on their own profile")).toBeInTheDocument();
    second.unmount();

    getReport.mockResolvedValue(
      detail(
        { contentType: "comment" },
        { profileOwnerHandle: null, mediaUrl: null, isSensitive: false, text: "hola" },
      ),
    );
    renderApp(`/reports/${ID}`);
    expect(await screen.findByText("Posted by @carlos_dev")).toBeInTheDocument();
    expect(screen.queryByText(/profile$/)).not.toBeInTheDocument();
  });

  test("con el enlace vencido ofrece recargar el detalle", async () => {
    const getReport = vi
      .spyOn(moderation, "getReport")
      .mockResolvedValue(detail({}, { evidenceExpiresAt: new Date(Date.now() - 1000).toISOString() }));
    const { user } = renderApp(`/reports/${ID}`);

    expect(await screen.findByText("The evidence link has expired")).toBeInTheDocument();
    const calls = getReport.mock.calls.length;
    getReport.mockResolvedValue(detail());
    await user.click(screen.getByRole("button", { name: "Reload" }));
    expect(await screen.findByAltText("Reported evidence")).toBeInTheDocument();
    expect(getReport.mock.calls.length).toBeGreaterThan(calls);
  });

  test("un video se muestra con <video> y el texto nunca como HTML", async () => {
    const payload = "<img src=x onerror=alert(1)>";
    vi.spyOn(moderation, "getReport").mockResolvedValue(
      detail({ statement: payload }, { mediaType: "video", isRevealed: true, text: payload }),
    );
    renderApp(`/reports/${ID}`);

    const video = await screen.findByLabelText("Reported video");
    expect(video.tagName).toBe("VIDEO");
    expect(within(screen.getByTestId("evidence-text")).getByText(payload)).toBeInTheDocument();
    expect(document.querySelector("img[src='x']")).toBeNull();
  });
});
