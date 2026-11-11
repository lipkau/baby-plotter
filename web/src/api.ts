import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  ApiError,
  BabyBuddyImportRequest,
  BabyBuddyImportResult,
  BabyBuddyPreview,
  Entry,
  EntryInput,
  Kid,
  KidInput,
} from "../../shared/types.ts";

export class RequestError extends Error {
  readonly issues: Record<string, string>;
  constructor(body: ApiError) {
    super(body.error);
    this.issues = Object.fromEntries((body.issues ?? []).map((i) => [i.path, i.message]));
  }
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
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => ({ error: `The server answered ${res.status}` }));
  if (!res.ok) throw new RequestError(data as ApiError);
  return data as T;
}

export const useKids = () => useQuery({ queryKey: ["kids"], queryFn: () => request<Kid[]>("GET", "/kids") });

export const useEntries = () =>
  useQuery({ queryKey: ["entries"], queryFn: () => request<Entry[]>("GET", "/entries") });

function useInvalidate() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries();
}

export function useSaveKid() {
  const onSuccess = useInvalidate();
  return useMutation({
    mutationFn: ({ id, ...kid }: KidInput & { id?: number }) =>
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
