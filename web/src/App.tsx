import type { UseQueryResult } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Link, Redirect, Route, Switch, useLocation } from "wouter";
import type { Me } from "../../shared/types.ts";
import { useEntries, useKids, useMe } from "./api.ts";
import { EntryForm } from "./components/EntryForm.tsx";
import { KidForm } from "./components/KidForm.tsx";
import { Dialog, Icon, KidDot } from "./components/ui.tsx";
import { Wordmark } from "./components/Wordmark.tsx";
import { DialogContext, type DialogState } from "./dialogs.tsx";
import { discardDrafts, takeDraft } from "./lib/draft.ts";
import { kidColor } from "./lib/palette.ts";
import { KidPage } from "./pages/KidPage.tsx";
import { Overview } from "./pages/Overview.tsx";
import { SettingsPage } from "./pages/SettingsPage.tsx";
import { SignedOut } from "./pages/SignedOut.tsx";

/** Checks who is signed in before anything else loads. */
export function App() {
  const me = useMe();
  if (me.isPending) return null;
  // A failed refresh keeps the last answer. Replacing the page then would throw away a half-filled form.
  if (me.data === undefined) {
    return (
      <main className="page">
        <LoadError queries={[me]} />
      </main>
    );
  }
  if (me.data === null) return <SignedOut />;
  // The key closes forms when someone else signed in from another tab.
  return <SignedInApp key={me.data.user?.id} me={me.data} />;
}

type LoadQuery = Pick<UseQueryResult, "data" | "error" | "isFetching" | "refetch">;

/** Says what could not be loaded or refreshed. Shows nothing while every query is fine. */
function LoadError({ queries }: { queries: LoadQuery[] }) {
  const failed = queries.filter((q) => q.error);
  if (!failed.length) return null;
  const hasData = queries.every((q) => q.data !== undefined);
  const retrying = failed.some((q) => q.isFetching);
  return (
    <div className="notice notice-error notice-action" role={hasData ? "status" : "alert"}>
      <p>
        {hasData && "Could not refresh, so this page may be out of date. "}
        {failed[0].error?.message}
      </p>
      <button
        type="button"
        className="button"
        disabled={retrying}
        onClick={() => {
          for (const q of failed) q.refetch();
        }}
      >
        {retrying ? "Trying again…" : "Try again"}
      </button>
    </div>
  );
}

function SignedInApp({ me }: { me: Me }) {
  const session = useMe();
  const kids = useKids();
  const entries = useEntries();
  const [dialog, setDialog] = useState<DialogState>(null);
  const [location, navigate] = useLocation();
  const close = () => setDialog(null);
  const kidList = kids.data ?? [];
  const pageKidId = Number(/^\/kids\/(\d+)/.exec(location)?.[1]);
  const pageKid = kidList.find((k) => k.id === pageKidId);
  // On the page of a kid you can't edit, a measurement would end up with another kid.
  const canAddEntry = pageKid ? pageKid.canEdit : kidList.some((k) => k.canEdit);

  const loaded = kids.data !== undefined && entries.data !== undefined;

  // biome-ignore lint/correctness/useExhaustiveDependencies: a draft is taken once, when there is data to show it with.
  useEffect(() => {
    if (!loaded) return;
    const draft = takeDraft(me.user?.id);
    if (!draft) return;
    const entry = entries.data?.find((e) => e.id === draft.entryId);
    // Someone else may have deleted the measurement or taken over the kid in the meantime.
    if (draft.entryId !== undefined && !entry) return;
    if (!kidList.some((k) => k.id === draft.kidId && k.canEdit)) return;
    setDialog({ kind: "entry", entry, draft });
  }, [loaded]);

  return (
    <DialogContext.Provider value={setDialog}>
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <header className="topbar">
        <Wordmark />
        <nav className="nav" aria-label="Main">
          <Link href="/" className={location === "/" ? "active" : ""}>
            Overview
          </Link>
          {kidList.map((k) => (
            <Link key={k.id} href={`/kids/${k.id}`} className={location === `/kids/${k.id}` ? "active" : ""}>
              <KidDot color={kidColor(k.color)} />
              {k.name}
            </Link>
          ))}
          <Link href="/settings" className={location === "/settings" ? "active" : ""}>
            Settings
          </Link>
        </nav>
        {canAddEntry && (
          <button
            type="button"
            className="button button-primary"
            onClick={() => setDialog({ kind: "entry", kidId: pageKid?.id })}
          >
            <Icon name="plus" />
            Add measurement
          </button>
        )}
        {me.user && (
          // A plain form post: works without JavaScript and is not triggerable cross-site (SameSite=Lax).
          <form method="post" action="/auth/logout" className="account" onSubmit={discardDrafts}>
            <span className="account-name" title={me.user.email ?? undefined}>
              {me.user.name}
            </span>
            <button type="submit" className="button button-quiet">
              Sign out
            </button>
          </form>
        )}
      </header>

      <main id="main" className="page">
        <LoadError queries={[session, kids, entries]} />
        {kids.data && entries.data && (
          <Switch>
            <Route path="/">
              <Overview kids={kids.data} entries={entries.data} />
            </Route>
            <Route path="/kids/:id">
              {(params) => {
                const kid = kidList.find((k) => k.id === Number(params.id));
                return kid ? (
                  <KidPage kid={kid} entries={entries.data} />
                ) : (
                  <p className="notice">
                    This kid no longer exists. <Link href="/">Back to the overview</Link>
                  </p>
                );
              }}
            </Route>
            <Route path="/signed-out">
              <Redirect to="/" />
            </Route>
            <Route path="/settings">
              <SettingsPage kids={kidList} />
            </Route>
            <Route>
              <p className="notice">
                Nothing here. <Link href="/">Back to the overview</Link>
              </p>
            </Route>
          </Switch>
        )}
      </main>

      <Dialog
        open={dialog?.kind === "entry"}
        title={dialog?.kind === "entry" && dialog.entry ? "Edit measurement" : "Add measurement"}
        onClose={close}
        wide
      >
        {dialog?.kind === "entry" && (
          <EntryForm userId={me.user?.id} kids={kidList} entries={entries.data ?? []} initial={dialog} onDone={close} />
        )}
      </Dialog>
      <Dialog
        open={dialog?.kind === "kid"}
        title={dialog?.kind === "kid" && dialog.kid ? `Edit ${dialog.kid.name}` : "Add a kid"}
        onClose={close}
      >
        {dialog?.kind === "kid" && (
          <KidForm
            kid={dialog.kid}
            onDone={(result) => {
              close();
              if (result?.saved && !dialog.kid) navigate(`/kids/${result.saved.id}`);
              if (result?.deleted) navigate("/");
            }}
          />
        )}
      </Dialog>
    </DialogContext.Provider>
  );
}
