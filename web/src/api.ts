import { QueryClient, useMutation, useQuery, type UseQueryOptions } from '@tanstack/react-query';
import type { z } from 'zod';
import type { ActionName, Actions } from '../../server/actions/index.ts';
import { toast } from './toast.tsx';

export type In<N extends ActionName> = z.input<Actions[N]['input']>;
export type Out<N extends ActionName> = Awaited<ReturnType<Actions[N]['run']>>;

export class ApiError extends Error {
  constructor(public code: string, message: string, public status: number, public action?: { label: string; to: string }, public field?: string) { super(message); }
}

export async function http<T = any>(path: string, body?: unknown): Promise<T> {
  let res: Response;
  try { res = await fetch(path, { method: body === undefined ? 'GET' : 'POST', headers: { 'content-type': 'application/json', 'x-techfluencers': '1' }, body: body === undefined ? undefined : JSON.stringify(body) }); }
  catch { throw new ApiError('offline', 'Techfluencers is not answering. Check that the app is still running.', 0); }
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const e = data?.error;
    if (res.status === 401 || res.status === 423) void client.invalidateQueries({ queryKey: ['auth'] });
    throw new ApiError(e?.code ?? 'http', e?.message ?? `The server returned an error (${res.status}).`, res.status, e?.action, e?.field);
  }
  return data as T;
}
export const api = <N extends ActionName>(name: N, input: In<N>): Promise<Out<N>> => http<{ data: Out<N> }>(`/api/actions/${name}`, input).then((r) => r.data);

export const client = new QueryClient({ defaultOptions: { queries: { staleTime: 10_000, retry: (n, e) => n < 1 && e instanceof ApiError && e.status >= 500, refetchOnWindowFocus: false } } });

export const showError = (e: unknown) => {
  if (e instanceof ApiError && (e.status === 401 || e.status === 423)) return;
  toast({ kind: 'error', text: e instanceof Error ? e.message : 'Something went wrong.', action: e instanceof ApiError ? e.action : undefined });
};

export function useApi<N extends ActionName>(name: N, input: In<N>, options: Partial<UseQueryOptions<Out<N>, Error>> = {}) {
  return useQuery<Out<N>, Error>({ queryKey: [name, input], queryFn: () => api(name, input), ...options });
}

/** Runs an action, refreshes what is on screen, and reports problems as a notification. */
export function useAct<N extends ActionName>(name: N, o: { done?: string | ((out: Out<N>, input: In<N>) => string | undefined); then?: (out: Out<N>, input: In<N>) => void } = {}) {
  return useMutation<Out<N>, Error, In<N>>({
    mutationFn: (input) => api(name, input),
    onSuccess: (out, input) => {
      void client.invalidateQueries({ predicate: (q) => q.queryKey[0] !== 'auth' });
      const text = typeof o.done === 'function' ? o.done(out, input) : o.done;
      if (text) toast({ text });
      o.then?.(out, input);
    },
    onError: showError,
  });
}
