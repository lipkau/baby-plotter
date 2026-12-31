import { QueryClient, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  ApiError,
  BabyBuddyImportRequest,
  BabyBuddyImportResult,
  BabyBuddyPreview,
  Backup,
  BackupKidPlan,
  Entry,
  EntryInput,
  Kid,
  KidUpdate,
  Me,
  Owner,
  RestoreRequest,
  RestoreResult,
} from "../../shared/types.ts";

export const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 30_000, refetchOnWindowFocus: true, retry: 1 } },
});

/** null means signed out: the API needs a session (OIDC mode) and there is none. */
export type MeState = Me | null;

const ME_KEY = ["me"];

export const useMe = () =>
  useQuery({
    queryKey: ME_KEY,
    queryFn: async (): Promise<MeState> => {
      const res = await fetch("/api/me").catch(() => null);
      if (!res) throw new RequestError({ error: "The server is not reachable. Check that the container is running." });
      if (res.status === 401) return null;
      if (!res.ok) throw new RequestError({ error: `The server answered ${res.status}` });
      return (await res.json()) as Me;
    },
    retry: false,
    staleTime: 5 * 60_000,
  });

export class RequestError extends Error {
  readonly issues: Record<string, string>;
  constructor(body: ApiError) {
    super(body.error);
    this.issues = Object.fromEntries((body.issues ?? []).map((i) => [i.path, i.message]));
  }
}

/** The part of a failed save that no form field shows: problems with other fields, or the error itself. */
export function formError(error: Error | null, fields: readonly string[]): string | undefined {
  if (!error) return undefined;
  const issues = error instanceof RequestError ? Object.entries(error.issues) : [];
  if (!issues.length) return error.message;
  const unplaced = issues.filter(([path]) => !fields.includes(path)).map(([, message]) => message);
  return unplaced.join(" ") || undefined;
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new RequestError({ error: "The server is not reachable. Check that the container is running." });
  }
  // The session ended (expired or signed out elsewhere): show the signed-out screen.
  if (res.status === 401) queryClient.setQueryData<MeState>(ME_KEY, null);
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => ({ error: `The server answered ${res.status}` }));
  if (!res.ok) throw new RequestError(data as ApiError);
  return data as T;
}

export const useKids = () => useQuery({ queryKey: ["kids"], queryFn: () => request<Kid[]>("GET", "/kids") });

/** Everyone who can be made an owner: people who have signed in at least once. */
export const useUsers = (enabled: boolean) =>
  useQuery({ queryKey: ["users"], queryFn: () => request<Owner[]>("GET", "/users"), enabled });

export const useEntries = () => useQuery({ queryKey: ["entries"], queryFn: () => request<Entry[]>("GET", "/entries") });

function useInvalidate() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries();
}

export function useSaveKid() {
  const onSuccess = useInvalidate();
  return useMutation({
    mutationFn: ({ id, ...kid }: KidUpdate & { id?: number }) =>
      id ? request<Kid>("PUT", `/kids/${id}`, kid) : request<Kid>("POST", "/kids", kid),
    onSuccess,
  });
}

export function useDeleteKid() {
  const onSuccess = useInvalidate();
  return useMutation({ mutationFn: (id: number) => request<void>("DELETE", `/kids/${id}`), onSuccess });
}

export function useSaveEntry() {
  const onSuccess = useInvalidate();
  return useMutation({
    mutationFn: ({ id, ...entry }: EntryInput & { id?: number }) =>
      id ? request<Entry>("PUT", `/entries/${id}`, entry) : request<Entry>("POST", "/entries", entry),
    onSuccess,
  });
}

export function useDeleteEntry() {
  const onSuccess = useInvalidate();
  return useMutation({ mutationFn: (id: number) => request<void>("DELETE", `/entries/${id}`), onSuccess });
}

export const previewBabyBuddy = (url: string, token: string) =>
  request<BabyBuddyPreview>("POST", "/import/babybuddy/preview", { url, token });

export function useImportBabyBuddy() {
  const onSuccess = useInvalidate();
  return useMutation({
    mutationFn: (req: BabyBuddyImportRequest) => request<BabyBuddyImportResult>("POST", "/import/babybuddy", req),
    onSuccess,
  });
}

/** Reads a backup file and asks the server what restoring it would add. Changes nothing. */
export const usePreviewBackup = () =>
  useMutation({
    mutationFn: async (file: File) => {
      const backup: unknown = await file
        .text()
        .then(JSON.parse)
        .catch(() => {
          throw new RequestError({ error: "This is not a Baby Plotter backup. Choose the .json file you downloaded." });
        });
      const plans = await request<BackupKidPlan[]>("POST", "/import/backup/preview", backup);
      // The server has checked it by now.
      return { backup: backup as Backup, plans };
    },
  });

export function useRestoreBackup() {
  const onSuccess = useInvalidate();
  return useMutation({
    mutationFn: (req: RestoreRequest) => request<RestoreResult>("POST", "/import/backup", req),
    onSuccess,
  });
}
