export type ApiErr = { code: string; message: string; details?: unknown };

export class ApiFailure extends Error {
  code: string;
  status: number;
  details?: unknown;
  constructor(status: number, payload: ApiErr) {
    super(payload.message || 'Erreur inattendue');
    this.code = payload.code;
    this.status = status;
    this.details = payload.details;
  }
}

type Options = { method?: string; body?: unknown; signal?: AbortSignal };

export async function api<T = any>(path: string, opts: Options = {}): Promise<T> {
  const hasBody = opts.body !== undefined;
  const res = await fetch(`/api${path}`, {
    method: opts.method || 'GET',
    credentials: 'include',
    signal: opts.signal,
    headers: hasBody ? { 'Content-Type': 'application/json' } : undefined,
    body: hasBody ? JSON.stringify(opts.body) : undefined,
  });
  const text = await res.text();
  let payload: any = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = null;
    }
  }
  if (!res.ok || (payload && payload.ok === false)) {
    const err: ApiErr = payload?.error || { code: `http_${res.status}`, message: `Erreur ${res.status}` };
    throw new ApiFailure(res.status, err);
  }
  return (payload ?? {}) as T;
}

/** Opération sensible : le backend exige une confirmation explicite. */
export function sensitive<T = any>(path: string, body: Record<string, unknown> = {}): Promise<T> {
  return api<T>(path, { method: 'POST', body: { ...body, confirm: true } });
}

export function post<T = any>(path: string, body: Record<string, unknown> = {}): Promise<T> {
  return api<T>(path, { method: 'POST', body });
}

export function patch<T = any>(path: string, body: Record<string, unknown> = {}): Promise<T> {
  return api<T>(path, { method: 'PATCH', body });
}

export function del<T = any>(path: string): Promise<T> {
  return api<T>(path, { method: 'DELETE' });
}

export function errorMessage(err: unknown, fallback = 'Une erreur est survenue.'): string {
  if (err instanceof ApiFailure) return err.message;
  if (err instanceof Error) return err.message;
  return fallback;
}
