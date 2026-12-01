// src/schemas/team.ts
import { z } from "zod";

export const roleSchema = z.enum(["admin", "moderator"]);

export const teamMemberSchema = z
  .object({
    user_id: z.string(),
    username: z.string(),
    profile_pic: z.string().nullable(),
    role: roleSchema,
    granted_by: z.string().nullable(),
    granted_at: z.string(),
    is_self: z.boolean(),
    is_last_admin: z.boolean(),
  })
  .strict();

export const teamResponseSchema = z.array(teamMemberSchema);

export type Role = z.infer<typeof roleSchema>;
export type TeamMemberDto = z.infer<typeof teamMemberSchema>;