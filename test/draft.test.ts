import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearDraft, discardDrafts, type EntryDraft, expireDraft, keepDraft, takeDraft } from "../web/src/lib/draft.ts";

const draft: EntryDraft = {
  kidId: 1,
  date: "2026-02-10",
  event: "U3",
  note: "",
  values: { weight: "4,2", length: "", head: "" },
};
const minutes = (n: number) => n * 60_000;

beforeEach(() => {
  const items = new Map<string, string>();
  vi.stubGlobal("sessionStorage", {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => items.set(key, value),
    removeItem: (key: string) => items.delete(key),
    get length() {
      return items.size;
    },
  });
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("measurement draft", () => {
  it("goes back to its author once", () => {
    keepDraft(1, draft);
    expect(takeDraft(1)).toEqual(draft);
    expect(takeDraft(1)).toBeNull();
  });

  it.each([2, undefined])("is never handed to someone else (%s), and is gone after they signed in", (other) => {
    keepDraft(1, draft);
    expect(takeDraft(other)).toBeNull();
    expect(sessionStorage).toHaveLength(0);
  });

  it("is too old after 15 minutes", () => {
    keepDraft(1, draft);
    vi.setSystemTime(Date.now() + minutes(15));
    expect(takeDraft(1)).toBeNull();
  });

  it("is removed while the signed-out page stays open", () => {
    keepDraft(1, draft);
    vi.setSystemTime(Date.now() + minutes(5));
    expireDraft();
    vi.advanceTimersByTime(minutes(10) - 1);
    expect(sessionStorage).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(sessionStorage).toHaveLength(0);
  });

  it("is dropped when its author signs out on purpose", () => {
    keepDraft(1, draft);
    discardDrafts();
    expect(sessionStorage).toHaveLength(0);
  });

  it("is lost without an error when the browser refuses storage", () => {
    const refuse = () => {
      throw new DOMException("The operation is insecure.", "SecurityError");
    };
    vi.stubGlobal("sessionStorage", { getItem: refuse, setItem: refuse, removeItem: refuse });
    keepDraft(1, draft);
    expireDraft()();
    expect(takeDraft(1)).toBeNull();
    discardDrafts();
  });

  it("is dropped, and not kept later, after signing out in another tab", async () => {
    keepDraft(1, draft);
    const otherTab = new BroadcastChannel("baby-plotter:sign-out");
    otherTab.postMessage(null);
    await vi.waitFor(() => expect(sessionStorage).toHaveLength(0));
    otherTab.close();

    keepDraft(1, draft);
    expect(sessionStorage).toHaveLength(0);
    takeDraft(1);
    keepDraft(1, draft);
    expect(takeDraft(1)).toEqual(draft);
    clearDraft();
  });
});
