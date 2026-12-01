import type { Owner } from "../shared/types.ts";

export interface Viewer {
  /** null without OIDC sign-in, where there are no user accounts. */
  userId: number | null;
  /** Admins, and everyone when there are no user accounts. */
  canEditAll: boolean;
}

/** Hono variables that every /api route can rely on. */
export interface ApiEnv {
  Variables: { viewer: Viewer };
}

export const NO_ACCOUNTS: Viewer = { userId: null, canEditAll: true };

interface OwnedKid {
  name: string;
  owners: Owner[];
}

export class ForbiddenError extends Error {}

export const canEdit = (viewer: Viewer, kid: OwnedKid) =>
  viewer.canEditAll || kid.owners.some((o) => o.id === viewer.userId);

/** Signed-in users can see every kid, but only change those this allows, including their measurements. */
export function requireEdit(viewer: Viewer, kid: OwnedKid) {
  if (canEdit(viewer, kid)) return;
  throw new ForbiddenError(
    kid.owners.length
      ? `Only ${kid.name}'s owners can change this`
      : `${kid.name} has no owner yet. Ask an admin to assign one.`,
  );
}
