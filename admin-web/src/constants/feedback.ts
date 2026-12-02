import type { AuthErrorReason } from "@/services/moderation/types";

// mensaje del login para cada motivo de rechazo
export const authErrorMessages: Record<AuthErrorReason, string> = {
  invalid_credentials: "Incorrect email or password",
  not_authorized: "You don't have access to the panel",
};

export const sessionNotices = {
  expired: "Your session expired. Please sign in again.",
  idle: "You were signed out after 30 minutes of inactivity.",
  suspended: "Your account is suspended, so you were signed out.",
  banned: "Your account was banned, so you were signed out.",
} as const;

export type SessionNotice = keyof typeof sessionNotices;

export const apiErrorMessages: Record<string, string> = {
  NOT_ASSIGNED: "This case is assigned to someone else",
  ALREADY_RESOLVED: "This report was already resolved",
  CANNOT_SANCTION_SELF: "You can't sanction yourself",
  CANNOT_SANCTION_MODERATOR: "Only an admin can sanction a moderator",
  CANNOT_SANCTION_ADMIN: "Admins can't be sanctioned from the panel",
  ALREADY_BANNED: "This account is already banned",
  INVALID_ACTION_FOR_TARGET: "That action doesn't apply to this content",
  AUTHOR_NOT_FOUND: "The author's account no longer exists",
  ALREADY_HAS_ROLE: "This person already has that role",
  ACCOUNT_SANCTIONED: "Suspended or banned accounts can't join the team",
  CANNOT_CHANGE_OWN_ROLE: "You can't change your own role",
  CANNOT_REMOVE_OWN_ROLE: "You can't remove your own role",
  LAST_ADMIN: "The team needs at least one admin",
  NOT_A_MEMBER: "This person is no longer on the team",
  ONLY_ADMIN_CAN_RESTORE: "Only an admin can undo another moderator's sanction",
  NOT_SANCTIONED: "This account isn't sanctioned",
  NOT_HIDDEN: "This content isn't hidden anymore",
};

export type ErrorKind = "forbidden" | "not-found" | "unexpected";

// textos de las paginas de error
export const errorPages: Record<
  ErrorKind,
  { title: string; code: string; heading: string; description: string; actionLabel: string }
> = {
  forbidden: {
    title: "Error 403",
    code: "403",
    heading: "You don't have permission to view this section",
    description: "This section is only available to admins.",
    actionLabel: "Back to dashboard",
  },
  "not-found": {
    title: "Error 404",
    code: "404",
    heading: "We couldn't find this page",
    description: "The link doesn't exist or the page has moved.",
    actionLabel: "Back to dashboard",
  },
  unexpected: {
    title: "Unexpected error",
    code: "Oops...",
    heading: "Something went wrong",
    description: "An unexpected error occurred. Your saved changes are safe.",
    actionLabel: "Reload",
  },
};

// aviso cuando una accion no se pudo guardar
export const actionFailedToast = {
  variant: "error" as const,
  title: "The action couldn't be applied",
  message: "No changes were saved. Please try again.",
};
