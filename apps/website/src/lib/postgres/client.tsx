"use client";
import { useContext, useState, type ReactNode } from "react";
import { QueryClient, QueryClientContext, QueryClientProvider, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Project } from "./contracts";
import type { ProposalDraftValue } from "../../../../../shared/proposal-draft";

export class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
export async function request<T>(path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const response = await fetch(`/api/postgres/${path}`, { method: body === undefined ? "GET" : "POST",
    credentials: "same-origin", cache: "no-store", signal,
    ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }) });
  const result = await response.json();
  if (!response.ok) throw new HttpError(response.status, result.error?.message ?? result.error ?? result.message ?? "Request failed");
  return result as T;
}
export function PostgresQueryProvider({ children }: { children: ReactNode }) {
  const parent=useContext(QueryClientContext);
  const [client] = useState(() => new QueryClient({ defaultOptions: {
    queries: { staleTime: 1000, retry: (count, error) => !(error instanceof HttpError && error.status < 500) && count < 2 },
    mutations: { retry: false, networkMode: "always" },
  } }));
  return parent ? children : <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}
export const projectKey = (userId: string, id: string) => ["postgres", userId, "project", id] as const;
export function usePostgresProject(userId: string, id: string) {
  return useQuery({ queryKey: projectKey(userId, id), queryFn: ({ signal }) => request<Project>(`projects/${id}`, undefined, signal),
    refetchInterval: 1500, refetchIntervalInBackground: true });
}
export function useSavePostgresDraft(userId: string, id: string) {
  const cache = useQueryClient();
  return useMutation({ mutationKey: [...projectKey(userId, id), "save"],
    mutationFn: async (input: { projectId: string; expectedVersion: number; value: ProposalDraftValue }) => {
      const result = await request<{ version: number }>(`projects/${id}/draft`, { expectedVersion: input.expectedVersion, value: input.value });
      return result.version;
    },
    onSettled: () => { void cache.invalidateQueries({ queryKey: projectKey(userId, id) }); },
  });
}
