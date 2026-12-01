import { useState } from "react";
import { Link, Redirect, Route, Switch, useLocation } from "wouter";
import type { Me } from "../../shared/types.ts";
import { useEntries, useKids, useMe } from "./api.ts";
import { EntryForm } from "./components/EntryForm.tsx";
import { KidForm } from "./components/KidForm.tsx";
import { Dialog, Icon, KidDot } from "./components/ui.tsx";
import { Wordmark } from "./components/Wordmark.tsx";
import { DialogContext, type DialogState } from "./dialogs.tsx";
import { kidColor } from "./lib/palette.ts";
import { KidPage } from "./pages/KidPage.tsx";
import { Overview } from "./pages/Overview.tsx";
import { SettingsPage } from "./pages/SettingsPage.tsx";
import { SignedOut } from "./pages/SignedOut.tsx";

/** Checks who is signed in before anything else loads. */
export function App() {
  const me = useMe();
  if (me.isPending) return null;
  if (me.error) {
    return (
      <main className="page">
        <p className="notice notice-error" role="alert">
          {me.error.message}
        </p>
      </main>
    );
  }
  if (me.data === null) return <SignedOut />;
  return <SignedInApp me={me.data} />;
}

function SignedInApp({ me }: { me: Me }) {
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
  const loadError = kids.error ?? entries.error;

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
          <form method="post" action="/auth/logout" className="account">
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
        {loadError ? (
          <p className="notice notice-error" role="alert">
            {loadError.message}
          </p>
        ) : kids.isPending || entries.isPending ? null : (
          <Switch>
            <Route path="/">
              <Overview kids={kidList} entries={entries.data ?? []} />
            </Route>
            <Route path="/kids/:id">
              {(params) => {
                const kid = kidList.find((k) => k.id === Number(params.id));
                return kid ? (
                  <KidPage kid={kid} entries={entries.data ?? []} />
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
          <EntryForm kids={kidList} entries={entries.data ?? []} initial={dialog} onDone={close} />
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
