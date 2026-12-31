import { createContext, useContext } from "react";
import type { Entry, Kid } from "../../shared/types.ts";
import type { EntryDraft } from "./lib/draft.ts";

export type DialogState =
  { kind: "entry"; kidId?: number; entry?: Entry; draft?: EntryDraft } | { kind: "kid"; kid?: Kid } | null;

export const DialogContext = createContext<(state: DialogState) => void>(() => {});

export const useOpenDialog = () => useContext(DialogContext);
