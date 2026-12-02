import { api, supabase } from "../backend";
import { createMockModerationService } from "./mock";
import { createReportDetailApi } from "./report-detail-api";
import { createReportsApi } from "./reports-api";
import { createSessionService } from "./session";
import { createTeamApi } from "./team-api";
import { createUsersApi } from "./users-api";
import type { ModerationService } from "./types";

export type * from "./types";
export { AuthError, CaseTakenError } from "./types";

const mock = createMockModerationService({ latencyMs: import.meta.env.MODE === "test" ? 0 : 250 });

// punto unico de datos de la app: para usar el backend real, cambiar esta asignacion
// por una implementacion de ModerationService que llame a la API (ver README)
export const moderation: ModerationService = supabase
  ? {
      ...mock,
      ...createSessionService(supabase.auth, api),
      ...createReportsApi(api),
      ...createReportDetailApi(api),
      ...createUsersApi(api),
      ...createTeamApi(api),
    }
  : mock;

// devuelve los datos simulados a su estado inicial; lo usan las pruebas
export const resetMockData = () => mock.reset();
