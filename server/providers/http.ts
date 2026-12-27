import { integration } from '../../shared/integrations.ts';
import { AppError } from '../errors.ts';

export class ProviderError extends AppError {
  constructor(public provider: string, public httpStatus: number, message: string, public body = '') {
    super('provider_error', message, 502, httpStatus === 401 || httpStatus === 403
      ? { label: `Check ${integration(provider)?.label ?? provider} key`, to: `/settings/integrations?focus=${provider}` } : undefined);
  }
  get retryable() { return this.httpStatus === 0 || this.httpStatus === 429 || this.httpStatus >= 500; }
}

/** Calls a provider and turns every failure into a message a person can act on. Never puts keys or URLs in errors. */
export async function call<T = any>(provider: string, url: string, init: RequestInit & { timeoutMs?: number } = {}): Promise<T> {
  const label = integration(provider)?.label ?? provider;
  let res: Response;
  try {
    res = await fetch(url, { ...init, signal: AbortSignal.timeout(init.timeoutMs ?? 30_000) });
  } catch (err: any) {
    throw new ProviderError(provider, 0, err?.name === 'TimeoutError' ? `${label} took too long to answer.` : `Could not reach ${label}. Check your internet connection.`);
  }
  const text = await res.text();
  if (!res.ok) {
    const why = res.status === 401 ? `${label} did not accept the key.`
      : res.status === 402 ? `${label} says the account is out of credit.`
      : res.status === 403 ? `${label} refused the request. The key may lack access, or the quota may be used up.`
      : res.status === 429 ? `${label} is limiting requests. Try again in a few minutes.`
      : `${label} returned an error (${res.status}).`;
    throw new ProviderError(provider, res.status, why, text.slice(0, 2000));
  }
  try { return (text ? JSON.parse(text) : null) as T; } catch { return text as T; }
}

export const json = (body: unknown, headers: Record<string, string> = {}): RequestInit => ({
  method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body),
});
