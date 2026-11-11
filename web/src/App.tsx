import { useState } from "react";
import { Link, Route, Switch, useLocation } from "wouter";
import { useEntries, useKids } from "./api.ts";
import { EntryForm } from "./components/EntryForm.tsx";
import { KidForm } from "./components/KidForm.tsx";
import { Dialog, Icon, KidDot } from "./components/ui.tsx";
import { DialogContext, type DialogState } from "./dialogs.tsx";
import { kidColor } from "./lib/palette.ts";
import { KidPage } from "./pages/KidPage.tsx";
import { Overview } from "./pages/Overview.tsx";
import { SettingsPage } from "./pages/SettingsPage.tsx";

function Wordmark() {
  return (
    <Link href="/" className="wordmark" aria-label="Baby Plotter, overview">
      <svg viewBox="0 0 32 32" aria-hidden="true">
        <path d="M5 26c6 0 8-4 10-9s4-9 12-9" className="wordmark-ref" />
        <path d="M5 26c5 0 8-2 10-6s5-8 12-8" className="wordmark-line" />
      </svg>
      Baby Plotter
    </Link>
  );
}

export function App() {
  const kids = useKids();
  const entries = useEntries();
  const [dialog, setDialog] = useState<DialogState>(null);
  const [location, navigate] = useLocation();
  const close = () => setDialog(null);
  const kidList = kids.data ?? [];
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
        {kidList.length > 0 && (
          <button
            type="button"
            className="button button-primary"
            onClick={() => {
              const match = /^\/kids\/(\d+)/.exec(location);
              setDialog({ kind: "entry", kidId: match ? Number(match[1]) : undefined });
            }}
          >
            <Icon name="plus" />
            Add measurement
          </button>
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
