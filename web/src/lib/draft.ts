import type { Metric } from "../../../shared/types.ts";

/** What someone typed into the measurement form, before it is parsed. */
export interface EntryDraft {
  /** The measurement being edited; unset for a new one. */
  entryId?: number;
  kidId?: number;
  date: string;
  event: string;
  note: string;
  values: Record<Metric, string>;
}

interface StoredDraft {
  userId: number;
  expires: number;
  draft: EntryDraft;
}

const KEY = "baby-plotter:entry-draft";
/** Enough to sign in again. The values are health data, so they don't wait for longer than that. */
const TTL_MS = 15 * 60_000;

// A device may be shared, so the draft lives in this tab only (sessionStorage), only while its author
// is signed out, and only its author gets it back.

/** A browser may refuse storage. That loses the draft, but must not take the page down with it. */
function attempt<T>(action: () => T): T | null {
  try {
    return action();
  } catch {
    return null;
  }
}

/** Someone chose to sign out in another tab, so what is open here is not kept when the session ends. */
let signedOutOnPurpose = false;
const signOuts = new BroadcastChannel("baby-plotter:sign-out");
signOuts.onmessage = () => {
  signedOutOnPurpose = true;
  clearDraft();
};

/** Call when the user chooses to sign out. */
export function discardDrafts() {
  clearDraft();
  signOuts.postMessage(null);
}

export const clearDraft = () => attempt(() => sessionStorage.removeItem(KEY));

export function keepDraft(userId: number, draft: EntryDraft) {
  if (signedOutOnPurpose) return;
  const stored: StoredDraft = { userId, expires: Date.now() + TTL_MS, draft };
  attempt(() => sessionStorage.setItem(KEY, JSON.stringify(stored)));
}

const read = () => attempt(() => JSON.parse(sessionStorage.getItem(KEY) ?? "null") as StoredDraft | null);

/** Hands over the draft of the user who just signed in, and forgets it, whoever it belongs to. */
export function takeDraft(userId: number | undefined): EntryDraft | null {
  const stored = read();
  clearDraft();
  signedOutOnPurpose = false;
  return stored && stored.userId === userId && stored.expires > Date.now() ? stored.draft : null;
}

/** Removes the draft when its time is up, for a signed-out page that stays open. Returns how to stop waiting. */
export function expireDraft(): () => void {
  const stored = read();
  if (!stored) return () => {};
  const timer = setTimeout(clearDraft, stored.expires - Date.now());
  return () => clearTimeout(timer);
}
